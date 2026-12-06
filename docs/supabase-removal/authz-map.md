# RLS のポリシー・関数と、Web のコードでの判定の対応表(フェーズ7 の 7-1)

[rls-inventory.md](rls-inventory.md)(2026-12-06 に、手元の素の PostgreSQL 15 で作り直したもの。ポリシー 45件・関数 16件)の各行について、
Web のどこでその表・関数を使っているか、RLS をやめたあとコードでどう判定するかを書く。

- 「service」: `asService` の中の操作。もともと RLS を通らない(ロールが権限を持つ)。判定はすでにコードにある。
- 管理画面(`src/app/admin/`・`admin-queries.ts`・`moderation.ts`)は、すべて `getAdminUser()`(`src/lib/admin.ts`。`is_admin()` と同じ決まり: role が admin・BAN でない・TOTP を登録していれば aal2)で確かめたあと `asService` で読み書きする。なので `*_admin_all` のポリシーは、Web からは使われていない。
- `ba_*`・`mfa_totp`・`profiles_select_auth` は、ログイン(Better Auth、ロール `ttech_auth`)用。RLS をやめても、ロールの `grant` で守る(表ごとの権限はフェーズ4 のまま)。
- `me` は、ログイン中の人の ID(`CurrentUser.id`)。

## ポリシー

| 表 | ポリシー | 操作 | 条件 | Web の場所 | コードに書く判定 |
|---|---|---|---|---|---|
| app_releases | releases_admin_all | ALL | is_admin() | service(管理画面) | `getAdminUser()`(済み) |
| app_releases | releases_select_owner | SELECT | 自分のアプリのリリース | `api/v1/me/account`(`apps` の中の `app_releases`) | `apps.developer_id = me` で絞った親の下だけを読む(済み。`whereRef` で親に限る) |
| app_releases | releases_select_public | SELECT | 公開のリリースで、親のアプリも公開・admin_only でない | `catalog.ts` の `latest_releases`(ビュー) | ビューの条件が同じ(`r.status = 'published' and a.status = 'published' and not a.admin_only`)。追加の判定は要らない |
| apps | apps_admin_all | ALL | is_admin() | service(管理画面) | `getAdminUser()`(済み) |
| apps | apps_select_owner | SELECT | developer_id = me | `api/v1/me/account` | `where apps.developer_id = me`(済み) |
| apps | apps_select_public | SELECT | status = 'published' and not admin_only | `catalog.ts`(`listApps`・`getPublishedApp`・`getIndex`) | **足す**: `and not apps.admin_only`(今は `status = 'published'` だけで、admin_only は RLS が外している) |
| ba_account・ba_session・ba_user・ba_verification | ba_*_auth | ALL | ttech_auth だけ | Better Auth | ロールの権限(済み) |
| categories | categories_admin_all | ALL | is_admin() | service(管理画面) | `getAdminUser()`(済み) |
| categories | categories_select | SELECT | true | `catalog.ts`(`listCategories`・`listApps`・`appQuery`) | 誰でも読める。判定なし |
| developers | developers_admin_all | ALL | is_admin() | service(管理画面) | `getAdminUser()`(済み) |
| developers | developers_select | SELECT | user_id = me or is_admin() | `account/page.tsx`、`api/v1/me/account`(承認待ちの一覧の開発者名) | `where user_id = me`(済み)。承認待ちの一覧は、下の「管理者だけ」で守る |
| developers | developers_select_public | SELECT | status = 'approved' | `catalog.ts` の `appQuery`(開発者名) | 公開のアプリの開発者は承認済み。**足す**: 埋め込みに `developers.status = 'approved'` |
| diary_blocks | diary_blocks_select | SELECT | blocker_id = me | `diary/blocks` GET | `where blocker_id = me`(済み) |
| diary_blocks | diary_blocks_insert | INSERT | blocker_id = me | 関数 `diary_block_user` の中だけ | 関数の新しい版(`_as`)が `p_actor` を使う |
| diary_blocks | diary_blocks_delete | DELETE | blocker_id = me | `diary/blocks/[userId]` DELETE | `where blocker_id = me`(済み) |
| diary_blocks | diary_blocks_not_banned | ALL | not is_banned() | 上の全部 | ログインの判定(BAN 中は 401) |
| diary_entries | diary_entries_select | SELECT | 自分の投稿か、ブロックの関係が無く(メンションされている・公開・友達限定で友達) | `diary/entries` GET(timeline)、`diary/photos/[...path]` GET、関数 `diary_report_entry` | **足す**: `authz.ts` の `diaryEntryVisibleTo(me)` を `where` に。BAN の人の投稿を外す条件(`not_banned` の using)も同じ関数に入れる |
| diary_entries | diary_entries_insert | INSERT | user_id = me | `diary/entries` POST・PUT | `user_id: user.id` を入れている(済み) |
| diary_entries | diary_entries_update | UPDATE | user_id = me(前後とも) | `diary/entries` PUT の `on conflict do update` | **足す**: 上書きは `where diary_entries.user_id = me` のときだけ(他人の id を送られたら、その行は更新しない) |
| diary_entries | diary_entries_delete | DELETE | user_id = me | `diary/entries/[id]` DELETE | **足す**: `where user_id = me` |
| diary_entries | diary_entries_not_banned | ALL | 自分が BAN でない。読むときは BAN の人の投稿を外す(自分のは除く) | 上の全部 | ログインの判定(BAN 中は 401)と、`diaryEntryVisibleTo` |
| diary_friendships | diary_friendships_select | SELECT | requester_id = me or addressee_id = me | `diary/friendships` GET | `where requester_id = me or addressee_id = me`(済み) |
| diary_friendships | diary_friendships_insert | INSERT | requester_id = me・status pending・responded_at null・BAN でない・ブロックの関係が無い | `diary/friendships` POST | **足す**: 挿入の前に `diary_blocked_between(me, addressee)` の判定(関係があれば 403)。他の列は既定値と `requester_id: user.id`(済み) |
| diary_friendships | diary_friendships_update | UPDATE | addressee_id = me | `diary/friendships/[id]` PATCH | **足す**: `where addressee_id = me` |
| diary_friendships | diary_friendships_delete | DELETE | requester か addressee が me | `diary/friendships/[id]` DELETE | **足す**: `where (requester_id = me or addressee_id = me)` |
| diary_friendships | diary_friendships_not_banned | ALL | not is_banned() | 上の全部 | ログインの判定(BAN 中は 401) |
| diary_reports | diary_reports_select | SELECT | reporter_id = me | Web では読んでいない(管理画面は service) | なし |
| diary_reports | diary_reports_not_banned | ALL | not is_banned() | 関数 `diary_report_entry` の中だけ | 関数の新しい版が判定(元と同じ) |
| mfa_totp | mfa_totp_auth | ALL | ttech_auth だけ | ログイン | ロールの権限(済み) |
| profiles | profiles_admin_all | ALL | is_admin() | service(管理画面) | `getAdminUser()`(済み) |
| profiles | profiles_select | SELECT | id = me or is_admin() | `account/page.tsx`、`api/v1/me/account` | `where id = me`(済み) |
| profiles | profiles_select_auth | SELECT | ttech_auth | ログイン | ロールの権限(済み) |
| profiles | profiles_update_self | UPDATE | id = me and not is_banned() | `api/account/profile` PATCH | `where id = me`(済み)。BAN 中はログインの判定で 401(済み) |
| review_reports | review_reports_admin_all・insert・not_banned | ALL・INSERT | 管理者・reporter_id = me・BAN でない | Web では利用者の権限で使っていない(管理画面は service) | なし |
| reviews | reviews_* (7件) | ALL・SELECT・INSERT・UPDATE・DELETE | 管理者・自分の・visible | Web では利用者の権限で使っていない(レビューの投稿の画面・API は無い。管理画面は service) | なし |

## ビュー

| ビュー | 中の条件 | Web の場所 | コードに書く判定 |
|---|---|---|---|
| diary_public_profiles | `banned_at is null and not is_banned()` | `diary/me` GET、`diary/profiles` GET(ids・friend_code) | 7-2 で `not is_banned()` を外したビューにする(下の「BAN の扱い」)。そのまま使う |
| latest_releases | 公開のリリースと公開のアプリ | `catalog.ts` | 上の `releases_select_public` と同じ。済み |

## 関数(security definer か、auth.uid() などを使うもの)

| 関数 | auth.uid() | Web の場所 | コードに書く判定 |
|---|---|---|---|
| admin_list_users | | service(管理画面) | `getAdminUser()`(済み) |
| diary_are_friends(a, b) | 使う(`me in (a, b)` のときだけ真) | ポリシーと `diary_report_entry` の中 | `diaryEntryVisibleTo` の中で、`me` を引数にした SQL(`exists (select 1 from diary_friendships where status = 'accepted' and ...)`)に直す |
| diary_blocked_between(a, b) | 使う(同上) | ポリシーと関数の中 | 同上(`exists (select 1 from diary_blocks where ...)`) |
| diary_block_user(p_target) | 使う | `diary/blocks` POST | 新しい版 `diary_block_user_as(p_actor, p_target)` を呼ぶ |
| diary_delete_my_account() | 使う | `diary/account` DELETE | 新しい版 `diary_delete_account_as(p_actor)` を呼ぶ |
| diary_find_by_friend_code(p_code) | 使う | `diary/profiles` GET(friend_code) | ビュー `diary_public_profiles` を `friend_code` で引く(下の「7-2 で手順書と変えたこと」)。7-6 で消す |
| diary_report_entry(p_entry_id, p_reason, p_detail) | 使う | `diary/reports` POST | 新しい版 `diary_report_entry_as(p_actor, ...)` |
| enforce_release_signing・handle_new_ba_user・handle_new_user・refresh_app_rating | | トリガー | そのまま(RLS と関係ない) |
| is_admin() | 使う | ポリシーの中だけ(Web は `current-user.ts` の同じ決まり) | 済み |
| is_approved_developer() | 使う | Web は呼んでいない(`developer.ts` がコードで判定) | 済み。7-6 で消す |
| is_banned() | 使う | `diary/photos` POST、ポリシー・ビュー・関数の中 | ログインの判定が受け持つ(下の「BAN の扱い」)。`diary/photos` POST は `profiles.banned_at` を直接読む |
| is_user_banned(p_user) | | ポリシーと関数の中 | そのまま使える(`auth.uid()` を使わない) |
| record_download | | service | 済み |

## BAN の扱い

BAN 中の人は、ログインの時点で断っている(`current-user.ts` の `isBanned`。Cookie でも Bearer でも 401。権限の表の `banned` の列)。
なので、ポリシーの「自分が BAN 中でない」(`*_not_banned`・`profiles_update_self` など)は、コードではログインの判定が受け持つ。
コードで足すのは「**他の人**が BAN 中なら、その人の投稿・プロフィールを見せない」の方だけ(`diaryEntryVisibleTo`・`diary_public_profiles`)。

## 7-2 で手順書と変えたこと

- `diary_find_by_friend_code` の新しい版は作らず、`diary_public_profiles` を友達コードで引く形にした(条件は同じ: BAN 中の人は出ない・空のコードは0件)。
- `diary_public_profiles` は、`not is_banned()`(見る人が BAN 中なら空)を外して作り直した(BAN 中の人はログインできないので結果は同じ。`auth.uid()` を使わないビューにするため)。
