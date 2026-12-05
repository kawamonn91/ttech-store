-- フェーズ4(B): Supabase Auth(auth.*)のユーザーを Better Auth(ba_*)に写し、DB の中の auth.* への依存を付け替える。
-- 本番では 4-13 の切り替えのときに適用する(ローカルの db reset では、ユーザーがいないので写しは0件)。
-- パスワードはハッシュ(bcrypt)のまま写す(Better Auth 側で bcrypt も確かめる。src/lib/auth.ts)。2段階認証は写さない(D-8。設定し直してもらう)。

-- 1. ユーザー
insert into public.ba_user (id, name, email, "emailVerified", "createdAt", "updatedAt")
select u.id,
       coalesce(nullif(p.display_name, ''), split_part(u.email, '@', 1)),
       lower(u.email),
       u.email_confirmed_at is not null,
       u.created_at,
       coalesce(u.updated_at, u.created_at)
from auth.users u left join public.profiles p on p.id = u.id
where u.email is not null and u.deleted_at is null
on conflict (id) do nothing;

-- 2. パスワード(providerId = 'credential'、accountId はユーザーの ID)
insert into public.ba_account (id, "accountId", "providerId", "userId", password, "createdAt", "updatedAt")
select gen_random_uuid(), u.id::text, 'credential', u.id, u.encrypted_password, u.created_at, now()
from auth.users u join public.ba_user b on b.id = u.id
where coalesce(u.encrypted_password, '') <> '';

-- 3. Google の紐づけ(accountId は Google のユーザー ID)
insert into public.ba_account (id, "accountId", "providerId", "userId", "createdAt", "updatedAt")
select gen_random_uuid(), i.provider_id, 'google', i.user_id, i.created_at, now()
from auth.identities i join public.ba_user b on b.id = i.user_id
where i.provider = 'google';

-- 4. profiles の外部キーを ba_user に付け替える(profiles にあって ba_user に無い ID があれば、ここで失敗して全体が戻る)
alter table public.profiles drop constraint profiles_id_fkey;
alter table public.profiles add constraint profiles_id_fkey foreign key (id) references public.ba_user (id) on delete cascade;

-- 5. 新規ユーザーのプロフィールを作るトリガーを ba_user に移す
drop trigger if exists on_auth_user_created on auth.users;

create or replace function public.handle_new_ba_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, display_name)
  values (new.id, coalesce(nullif(new.name, ''), split_part(new.email, '@', 1), ''))
  on conflict (id) do nothing;
  return new;
end;
$$;
revoke all on function public.handle_new_ba_user() from public, anon, authenticated;

create trigger on_ba_user_created
  after insert on public.ba_user
  for each row execute function public.handle_new_ba_user();

-- 6. auth.* を読んでいた関数を書き換える(意味は同じ)
-- 管理者: TOTP を登録済みなら、セッションが aal2 のときだけ管理者として扱う
create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.profiles p
    where p.id = auth.uid()
      and p.role = 'admin'
      and p.banned_at is null
  )
  and (
    not exists (
      select 1
      from public.mfa_totp f
      where f.user_id = auth.uid()
        and f.verified_at is not null
    )
    or coalesce(auth.jwt() ->> 'aal', 'aal1') = 'aal2'
  );
$$;

-- 管理画面のユーザー一覧(戻り値の列の名前と型は変えない)
create or replace function public.admin_list_users(p_q text default null, p_banned_only boolean default false, p_limit integer default 30, p_offset integer default 0)
returns table (id uuid, email text, display_name text, role public.user_role, provider text, created_at timestamptz, last_sign_in_at timestamptz, banned_at timestamptz, ban_reason text, diary_count bigint, review_count bigint, reports_against bigint, total bigint)
language sql
stable
security definer
set search_path = public
as $$
  select
    p.id,
    u.email,
    p.display_name,
    p.role,
    case when exists (select 1 from public.ba_account a where a."userId" = p.id and a."providerId" = 'google') then 'google' else 'email' end,
    p.created_at,
    (select max(s."createdAt") from public.ba_session s where s."userId" = p.id),
    p.banned_at,
    p.ban_reason,
    (select count(*) from public.diary_entries d where d.user_id = p.id),
    (select count(*) from public.reviews r where r.user_id = p.id),
    (select count(*) from public.diary_reports x where x.reported_user_id = p.id),
    count(*) over ()
  from public.profiles p
  join public.ba_user u on u.id = p.id
  where (not p_banned_only or p.banned_at is not null)
    and (
      coalesce(p_q, '') = ''
      or u.email ilike '%' || replace(replace(p_q, '%', ''), '_', '') || '%'
      or p.display_name ilike '%' || replace(replace(p_q, '%', ''), '_', '') || '%'
    )
  order by p.created_at desc
  limit least(greatest(p_limit, 1), 100)
  offset greatest(p_offset, 0);
$$;

-- 日記アプリからのアカウントの削除(管理者・開発者は対象外のまま)
create or replace function public.diary_delete_my_account()
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role public.user_role;
begin
  if auth.uid() is null then
    raise exception 'ログインしてください';
  end if;

  select role into v_role from public.profiles where id = auth.uid();
  if v_role is distinct from 'user' then
    raise exception '管理者・開発者のアカウントは、アプリからは削除できません';
  end if;

  delete from public.ba_user where id = auth.uid();
end;
$$;
