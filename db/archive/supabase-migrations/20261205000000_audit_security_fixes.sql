-- セキュリティ監査修正マイグレーション (2026-12-05)
--   1. diary_friendships_insert で status='pending' かつ responded_at is null を必須化し、自己承認 INSERT による RLS バイパスを防止
--   2. diary_friendships の UPDATE 権限を (status, responded_at) 列のみに限定
--   3. diary_reports への直接 INSERT を閉じ、diary_report_entry() を SECURITY DEFINER 化（閲覧権限・BAN 確認付き）
--   4. reviews_update_self で管理者が非表示にしたレビューの再公開を禁止（USING に status='visible' 追加＋列権限を rating/body のみに限定）
--   5. diary_are_friends(a, b) を当事者（auth.uid() in (a, b)）のみかつ authenticated 専用に制限
--   6. diary_public_profiles から BAN ユーザーを除外し、コード完全一致検索 RPC（diary_find_by_friend_code）を追加

-- ---------------------------------------------------------------- 1 & 2. 友達申請の自己承認 INSERT 防止・更新列制限
drop policy if exists diary_friendships_insert on public.diary_friendships;
create policy diary_friendships_insert on public.diary_friendships for insert
  to authenticated
  with check (
    requester_id = auth.uid()
    and status = 'pending'
    and responded_at is null
    and not public.is_banned()
    and not public.diary_blocked_between(requester_id, addressee_id)
  );

revoke update on public.diary_friendships from authenticated;
grant update (status, responded_at) on public.diary_friendships to authenticated;

-- ---------------------------------------------------------------- 3. diary_reports 直接 INSERT 禁止 + SECURITY DEFINER 化
drop policy if exists diary_reports_insert on public.diary_reports;
revoke insert on public.diary_reports from authenticated;

create or replace function public.diary_report_entry(p_entry_id uuid, p_reason text, p_detail text default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_me uuid := auth.uid();
  v_owner uuid;
  v_body text;
begin
  if v_me is null then
    raise exception 'ログインしてください';
  end if;
  if public.is_banned() then
    raise exception 'このアカウントは利用停止中のため報告できません';
  end if;

  select e.user_id, e.body into v_owner, v_body
  from public.diary_entries e
  where e.id = p_entry_id
    and not public.is_user_banned(e.user_id)
    and (
      e.user_id = v_me
      or (
        not public.diary_blocked_between(v_me, e.user_id)
        and (
          v_me = any (e.mentioned_user_ids)
          or e.visibility = 'public'
          or (e.visibility = 'friends' and public.diary_are_friends(v_me, e.user_id))
        )
      )
    );

  if v_owner is null then
    raise exception '報告する投稿が見つかりません';
  end if;
  if v_owner = v_me then
    raise exception '自分の投稿は報告できません';
  end if;

  insert into public.diary_reports (reporter_id, entry_id, reported_user_id, reason, detail, entry_body)
  values (v_me, p_entry_id, v_owner, p_reason, nullif(trim(p_detail), ''), v_body)
  on conflict (reporter_id, entry_id) do nothing;
end;
$$;

revoke all on function public.diary_report_entry(uuid, text, text) from public, anon;
grant execute on function public.diary_report_entry(uuid, text, text) to authenticated;

-- ---------------------------------------------------------------- 4. 非表示レビューの本人による再公開を防止
drop policy if exists reviews_update_self on public.reviews;
create policy reviews_update_self on public.reviews for update
  to authenticated
  using (user_id = auth.uid() and status = 'visible' and not public.is_banned())
  with check (user_id = auth.uid() and status = 'visible' and not public.is_banned());

revoke update on public.reviews from authenticated;
grant update (rating, body) on public.reviews to authenticated;

-- ---------------------------------------------------------------- 5. diary_are_friends のオラクル対策
create or replace function public.diary_are_friends(a uuid, b uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select auth.uid() is not null
    and auth.uid() in (a, b)
    and exists (
      select 1 from public.diary_friendships
      where status = 'accepted'
        and ((requester_id = a and addressee_id = b) or (requester_id = b and addressee_id = a))
    );
$$;

revoke all on function public.diary_are_friends(uuid, uuid) from public, anon;
grant execute on function public.diary_are_friends(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------- 6. diary_public_profiles の BAN 除外 + コード完全一致検索 RPC
create or replace view public.diary_public_profiles as
  select id, display_name, friend_code
  from public.profiles
  where banned_at is null
    and not public.is_banned();

grant select on public.diary_public_profiles to authenticated;

create or replace function public.diary_find_by_friend_code(p_code text)
returns table (id uuid, display_name text, friend_code text)
language sql
stable
security definer
set search_path = public
as $$
  select p.id, p.display_name, p.friend_code
  from public.profiles p
  where auth.uid() is not null
    and not public.is_banned()
    and p.banned_at is null
    and p.friend_code = upper(btrim(p_code))
    and char_length(btrim(p_code)) > 0
  limit 1;
$$;

revoke all on function public.diary_find_by_friend_code(text) from public, anon;
grant execute on function public.diary_find_by_friend_code(text) to authenticated;
