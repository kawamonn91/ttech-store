-- フェーズ7 の 7-2: auth.uid() を使う関数の代わりに、「誰の操作か」を引数で受け取る版を足す(元の関数は 7-6 で消す)。
-- 中身は元の関数の auth.uid() を引数に置き換えたもの。diary_report_entry_as は、auth.uid() を使う
-- diary_blocked_between・diary_are_friends も、同じ条件の exists に置き換えた。
-- あわせて diary_public_profiles から not is_banned() を外す(BAN 中の人はログインの時点で断っているので、結果は変わらない)。

CREATE FUNCTION public.diary_block_user_as(p_actor uuid, p_target uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if p_actor is null then
    raise exception 'ログインしてください';
  end if;
  if p_target = p_actor then
    raise exception '自分自身はブロックできません';
  end if;
  if not exists (select 1 from public.profiles where id = p_target) then
    raise exception '相手が見つかりません';
  end if;

  insert into public.diary_blocks (blocker_id, blocked_id)
  values (p_actor, p_target)
  on conflict do nothing;

  delete from public.diary_friendships
  where (requester_id = p_actor and addressee_id = p_target)
     or (requester_id = p_target and addressee_id = p_actor);
end;
$$;

CREATE FUNCTION public.diary_delete_account_as(p_actor uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_role public.user_role;
begin
  if p_actor is null then
    raise exception 'ログインしてください';
  end if;

  select role into v_role from public.profiles where id = p_actor;
  if v_role is distinct from 'user' then
    raise exception '管理者・開発者のアカウントは、アプリからは削除できません';
  end if;

  delete from public.ba_user where id = p_actor;
end;
$$;

CREATE FUNCTION public.diary_report_entry_as(p_actor uuid, p_entry_id uuid, p_reason text, p_detail text DEFAULT NULL::text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_me uuid := p_actor;
  v_owner uuid;
  v_body text;
begin
  if v_me is null then
    raise exception 'ログインしてください';
  end if;
  if public.is_user_banned(v_me) then
    raise exception 'このアカウントは利用停止中のため報告できません';
  end if;

  select e.user_id, e.body into v_owner, v_body
  from public.diary_entries e
  where e.id = p_entry_id
    and not public.is_user_banned(e.user_id)
    and (
      e.user_id = v_me
      or (
        not exists (select 1 from public.diary_blocks b where (b.blocker_id = v_me and b.blocked_id = e.user_id) or (b.blocker_id = e.user_id and b.blocked_id = v_me))
        and (
          v_me = any (e.mentioned_user_ids)
          or e.visibility = 'public'
          or (e.visibility = 'friends' and exists (select 1 from public.diary_friendships f where f.status = 'accepted' and ((f.requester_id = v_me and f.addressee_id = e.user_id) or (f.requester_id = e.user_id and f.addressee_id = v_me))))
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

REVOKE ALL ON FUNCTION public.diary_block_user_as(p_actor uuid, p_target uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.diary_block_user_as(p_actor uuid, p_target uuid) TO authenticated;
GRANT ALL ON FUNCTION public.diary_block_user_as(p_actor uuid, p_target uuid) TO service_role;
REVOKE ALL ON FUNCTION public.diary_delete_account_as(p_actor uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.diary_delete_account_as(p_actor uuid) TO authenticated;
GRANT ALL ON FUNCTION public.diary_delete_account_as(p_actor uuid) TO service_role;
REVOKE ALL ON FUNCTION public.diary_report_entry_as(p_actor uuid, p_entry_id uuid, p_reason text, p_detail text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.diary_report_entry_as(p_actor uuid, p_entry_id uuid, p_reason text, p_detail text) TO authenticated;
GRANT ALL ON FUNCTION public.diary_report_entry_as(p_actor uuid, p_entry_id uuid, p_reason text, p_detail text) TO service_role;

CREATE OR REPLACE VIEW public.diary_public_profiles AS
 SELECT id,
    display_name,
    friend_code
   FROM public.profiles
  WHERE (banned_at IS NULL);
