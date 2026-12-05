# RLS ポリシーの一覧

`web/scripts/rls-inventory.mjs` で、手元の検証環境の DB(全マイグレーションを適用したもの)から作った一覧。フェーズ7で、各ポリシーを Web のコードのどこで判定するかの対応表を作るときに使う。

ポリシー: 46 件

| schema | table | policy | cmd | roles | using | with check |
|---|---|---|---|---|---|---|
| public | app_releases | releases_admin_all | ALL | {public} | is_admin() | is_admin() |
| public | app_releases | releases_select_owner | SELECT | {public} | (EXISTS ( SELECT 1 FROM apps a WHERE ((a.id = app_releases.app_id) AND (a.developer_id = auth.uid())))) |  |
| public | app_releases | releases_select_public | SELECT | {public} | ((status = 'published'::release_status) AND (EXISTS ( SELECT 1 FROM apps a WHERE ((a.id = app_releases.app_id) AND (a.status = 'published'::app_status) AND (NOT a.admin_only))))) |  |
| public | apps | apps_admin_all | ALL | {public} | is_admin() | is_admin() |
| public | apps | apps_select_owner | SELECT | {public} | (developer_id = auth.uid()) |  |
| public | apps | apps_select_public | SELECT | {public} | ((status = 'published'::app_status) AND (NOT admin_only)) |  |
| public | categories | categories_admin_all | ALL | {public} | is_admin() | is_admin() |
| public | categories | categories_select | SELECT | {public} | true |  |
| public | developers | developers_admin_all | ALL | {public} | is_admin() | is_admin() |
| public | developers | developers_select | SELECT | {public} | ((user_id = auth.uid()) OR is_admin()) |  |
| public | developers | developers_select_public | SELECT | {public} | (status = 'approved'::developer_status) |  |
| public | diary_blocks | diary_blocks_delete | DELETE | {public} | (blocker_id = auth.uid()) |  |
| public | diary_blocks | diary_blocks_insert | INSERT | {public} |  | (blocker_id = auth.uid()) |
| public | diary_blocks | diary_blocks_not_banned | ALL | {authenticated} | (NOT is_banned()) | (NOT is_banned()) |
| public | diary_blocks | diary_blocks_select | SELECT | {public} | (blocker_id = auth.uid()) |  |
| public | diary_entries | diary_entries_delete | DELETE | {public} | (user_id = auth.uid()) |  |
| public | diary_entries | diary_entries_insert | INSERT | {public} |  | (user_id = auth.uid()) |
| public | diary_entries | diary_entries_not_banned | ALL | {authenticated} | ((NOT is_banned()) AND ((user_id = auth.uid()) OR (NOT is_user_banned(user_id)))) | (NOT is_banned()) |
| public | diary_entries | diary_entries_select | SELECT | {authenticated} | ((user_id = auth.uid()) OR ((NOT diary_blocked_between(auth.uid(), user_id)) AND ((auth.uid() = ANY (mentioned_user_ids)) OR (visibility = 'public'::diary_visibility) OR ((visibility = 'friends'::diary_visibility) AND diary_are_friends(auth.uid(), user_id))))) |  |
| public | diary_entries | diary_entries_update | UPDATE | {public} | (user_id = auth.uid()) | (user_id = auth.uid()) |
| public | diary_friendships | diary_friendships_delete | DELETE | {public} | ((requester_id = auth.uid()) OR (addressee_id = auth.uid())) |  |
| public | diary_friendships | diary_friendships_insert | INSERT | {authenticated} |  | ((requester_id = auth.uid()) AND (status = 'pending'::diary_friend_status) AND (responded_at IS NULL) AND (NOT is_banned()) AND (NOT diary_blocked_between(requester_id, addressee_id))) |
| public | diary_friendships | diary_friendships_not_banned | ALL | {authenticated} | (NOT is_banned()) | (NOT is_banned()) |
| public | diary_friendships | diary_friendships_select | SELECT | {public} | ((requester_id = auth.uid()) OR (addressee_id = auth.uid())) |  |
| public | diary_friendships | diary_friendships_update | UPDATE | {authenticated} | (addressee_id = auth.uid()) | (addressee_id = auth.uid()) |
| public | diary_reports | diary_reports_not_banned | ALL | {authenticated} | (NOT is_banned()) | (NOT is_banned()) |
| public | diary_reports | diary_reports_select | SELECT | {public} | (reporter_id = auth.uid()) |  |
| public | profiles | profiles_admin_all | ALL | {public} | is_admin() | is_admin() |
| public | profiles | profiles_select | SELECT | {public} | ((id = auth.uid()) OR is_admin()) |  |
| public | profiles | profiles_update_self | UPDATE | {authenticated} | ((id = auth.uid()) AND (NOT is_banned())) | ((id = auth.uid()) AND (NOT is_banned())) |
| public | review_reports | review_reports_admin_all | ALL | {public} | is_admin() | is_admin() |
| public | review_reports | review_reports_insert | INSERT | {public} |  | (reporter_id = auth.uid()) |
| public | review_reports | review_reports_not_banned | ALL | {authenticated} | (NOT is_banned()) | (NOT is_banned()) |
| public | reviews | reviews_admin_all | ALL | {public} | is_admin() | is_admin() |
| public | reviews | reviews_delete_self | DELETE | {public} | (user_id = auth.uid()) |  |
| public | reviews | reviews_insert_self | INSERT | {public} |  | ((user_id = auth.uid()) AND (status = 'visible'::review_status)) |
| public | reviews | reviews_not_banned | ALL | {authenticated} | (NOT is_banned()) | (NOT is_banned()) |
| public | reviews | reviews_select | SELECT | {public} | ((status = 'visible'::review_status) OR (user_id = auth.uid()) OR is_admin()) |  |
| public | reviews | reviews_update_self | UPDATE | {authenticated} | ((user_id = auth.uid()) AND (status = 'visible'::review_status) AND (NOT is_banned())) | ((user_id = auth.uid()) AND (status = 'visible'::review_status) AND (NOT is_banned())) |
| storage | objects | app_media_delete_admin | DELETE | {authenticated} | ((bucket_id = 'app-media'::text) AND is_admin()) |  |
| storage | objects | app_media_update_admin | UPDATE | {authenticated} | ((bucket_id = 'app-media'::text) AND is_admin()) |  |
| storage | objects | app_media_write_admin | INSERT | {authenticated} |  | ((bucket_id = 'app-media'::text) AND is_admin()) |
| storage | objects | diary_media_delete | DELETE | {public} | ((bucket_id = 'diary-media'::text) AND ((storage.foldername(name))[2] = (auth.uid())::text)) |  |
| storage | objects | diary_media_insert | INSERT | {public} |  | ((bucket_id = 'diary-media'::text) AND ((storage.foldername(name))[2] = (auth.uid())::text)) |
| storage | objects | diary_media_not_banned | ALL | {authenticated} | ((bucket_id <> 'diary-media'::text) OR (NOT is_banned())) | ((bucket_id <> 'diary-media'::text) OR (NOT is_banned())) |
| storage | objects | diary_media_read | SELECT | {public} | ((bucket_id = 'diary-media'::text) AND (auth.uid() IS NOT NULL) AND (((storage.foldername(name))[2] = (auth.uid())::text) OR (EXISTS ( SELECT 1 FROM diary_entries e WHERE ((e.photo_path = objects.name) AND ((storage.foldername(objects.name))[2] = (e.user_id)::text)))))) |  |

## security definer の関数(public): 15 件

| 関数 | 引数 |
|---|---|
| admin_list_users | p_q text, p_banned_only boolean, p_limit integer, p_offset integer |
| diary_are_friends | a uuid, b uuid |
| diary_block_user | p_target uuid |
| diary_blocked_between | a uuid, b uuid |
| diary_delete_my_account |  |
| diary_find_by_friend_code | p_code text |
| diary_report_entry | p_entry_id uuid, p_reason text, p_detail text |
| enforce_release_signing |  |
| handle_new_user |  |
| is_admin |  |
| is_approved_developer |  |
| is_banned |  |
| is_user_banned | p_user uuid |
| record_download | p_release_id uuid, p_user_id uuid, p_device_hash text |
| refresh_app_rating |  |
