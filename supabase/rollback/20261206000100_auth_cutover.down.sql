-- 20261206000100_auth_cutover の戻し(ops.md の 6-1)。6 → 5 → 4 の順に戻してから、写した行を消す。
-- 注意: 4(外部キー)を戻す前に ba_user を消すと、外部キーの連鎖で profiles まで消える。必ずこの順番で流す。

-- 6. 関数を元の定義に戻す(20261205000000_audit_security_fixes.sql までの定義)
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
      from auth.mfa_factors f
      where f.user_id = auth.uid()
        and f.status::text = 'verified'
    )
    or coalesce(auth.jwt() ->> 'aal', 'aal1') = 'aal2'
  );
$$;

create or replace function public.admin_list_users(p_q text default null, p_banned_only boolean default false, p_limit integer default 30, p_offset integer default 0)
returns table (id uuid, email text, display_name text, role public.user_role, provider text, created_at timestamptz, last_sign_in_at timestamptz, banned_at timestamptz, ban_reason text, diary_count bigint, review_count bigint, reports_against bigint, total bigint)
language sql
stable
security definer
set search_path = public
as $$
  select
    p.id,
    u.email::text,
    p.display_name,
    p.role,
    coalesce(u.raw_app_meta_data ->> 'provider', 'email'),
    p.created_at,
    u.last_sign_in_at,
    p.banned_at,
    p.ban_reason,
    (select count(*) from public.diary_entries d where d.user_id = p.id),
    (select count(*) from public.reviews r where r.user_id = p.id),
    (select count(*) from public.diary_reports x where x.reported_user_id = p.id),
    count(*) over ()
  from public.profiles p
  join auth.users u on u.id = p.id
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

create or replace function public.diary_delete_my_account()
returns void
language plpgsql
security definer
set search_path = public, auth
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

  delete from auth.users where id = auth.uid();
end;
$$;

-- 5. トリガーを auth.users に戻す
drop trigger if exists on_ba_user_created on public.ba_user;
drop function if exists public.handle_new_ba_user();
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- 4. profiles の外部キーを auth.users に戻す。切り替えの後に Better Auth で登録した人は auth.users にいないので、
--    既存の行は確かめない(not valid)。そうした人のプロフィールは手で整理する(ops.md の 6-1 の報告に書く)
alter table public.profiles drop constraint profiles_id_fkey;
alter table public.profiles add constraint profiles_id_fkey foreign key (id) references auth.users (id) on delete cascade not valid;

-- 1〜3. 写した行(と、切り替えの後にできたセッション・TOTP)を消す。外部キーを戻した後なので profiles は消えない
delete from public.ba_user;

delete from ops.applied_migrations where name = '20261206000100_auth_cutover';
