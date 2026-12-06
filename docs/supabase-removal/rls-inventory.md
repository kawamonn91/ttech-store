# RLS ポリシーの一覧

`web/scripts/rls-inventory.mjs` で、手元の検証環境の DB(全マイグレーションを適用したもの)から作った一覧。フェーズ7で、各ポリシーを Web のコードのどこで判定するかの対応表を作るときに使う。

ポリシー: 45 件

| schema | table | policy | cmd | roles | using | with check |
|---|---|---|---|---|---|---|
| public | app_releases | releases_admin_all | ALL | {public} | is_admin() | is_admin() |
| public | app_releases | releases_select_owner | SELECT | {public} | (EXISTS ( SELECT 1 FROM apps a WHERE ((a.id = app_releases.app_id) AND (a.developer_id = auth.uid())))) |  |
| public | app_releases | releases_select_public | SELECT | {public} | ((status = 'published'::release_status) AND (EXISTS ( SELECT 1 FROM apps a WHERE ((a.id = app_releases.app_id) AND (a.status = 'published'::app_status) AND (NOT a.admin_only))))) |  |
| public | apps | apps_admin_all | ALL | {public} | is_admin() | is_admin() |
| public | apps | apps_select_owner | SELECT | {public} | (developer_id = auth.uid()) |  |
| public | apps | apps_select_public | SELECT | {public} | ((status = 'published'::app_status) AND (NOT admin_only)) |  |
| public | ba_account | ba_account_auth | ALL | {ttech_auth} | true | true |
| public | ba_session | ba_session_auth | ALL | {ttech_auth} | true | true |
| public | ba_user | ba_user_auth | ALL | {ttech_auth} | true | true |
| public | ba_verification | ba_verification_auth | ALL | {ttech_auth} | true | true |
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
| public | mfa_totp | mfa_totp_auth | ALL | {ttech_auth} | true | true |
| public | profiles | profiles_admin_all | ALL | {public} | is_admin() | is_admin() |
| public | profiles | profiles_select | SELECT | {public} | ((id = auth.uid()) OR is_admin()) |  |
| public | profiles | profiles_select_auth | SELECT | {ttech_auth} | true |  |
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

## security definer か、auth.uid() などを使う関数(public・private): 16 件

| 関数 | 引数 | security definer | auth.uid() などを使う |
|---|---|---|---|
| public.admin_list_users | p_q text, p_banned_only boolean, p_limit integer, p_offset integer | はい |  |
| public.diary_are_friends | a uuid, b uuid | はい | はい |
| public.diary_block_user | p_target uuid | はい | はい |
| public.diary_blocked_between | a uuid, b uuid | はい | はい |
| public.diary_delete_my_account |  | はい | はい |
| public.diary_find_by_friend_code | p_code text | はい | はい |
| public.diary_report_entry | p_entry_id uuid, p_reason text, p_detail text | はい | はい |
| public.enforce_release_signing |  | はい |  |
| public.handle_new_ba_user |  | はい |  |
| public.handle_new_user |  | はい |  |
| public.is_admin |  | はい | はい |
| public.is_approved_developer |  | はい | はい |
| public.is_banned |  | はい | はい |
| public.is_user_banned | p_user uuid | はい |  |
| public.record_download | p_release_id uuid, p_user_id uuid, p_device_hash text | はい |  |
| public.refresh_app_rating |  | はい |  |
