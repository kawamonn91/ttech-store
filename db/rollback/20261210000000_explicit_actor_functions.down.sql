-- 20261210000000_explicit_actor_functions の取り消し
DROP FUNCTION IF EXISTS public.diary_block_user_as(uuid, uuid);
DROP FUNCTION IF EXISTS public.diary_delete_account_as(uuid);
DROP FUNCTION IF EXISTS public.diary_report_entry_as(uuid, uuid, text, text);
CREATE OR REPLACE VIEW public.diary_public_profiles AS
 SELECT id,
    display_name,
    friend_code
   FROM public.profiles
  WHERE ((banned_at IS NULL) AND (NOT public.is_banned()));
delete from ops.applied_migrations where name = '20261210000000_explicit_actor_functions';
