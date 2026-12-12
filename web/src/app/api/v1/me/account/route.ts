import { jsonArrayFrom, jsonObjectFrom } from "kysely/helpers/postgres";
import { adminStatus, currentUserFromBearer } from "@/lib/current-user";
import { withDb } from "@/lib/db";
import { internalError, jsonError, jsonOk } from "@/lib/http";

/**
 * ストアアプリのアカウント画面の読み取りを1回にまとめたもの(Bearer 必須)。
 * 形は、アプリがこれまで PostgREST に送っていた3つの読み取りと同じ(snake_case・同じ入れ子)。中身は asUser なので RLS がそのまま効く。
 *  - role: profiles の自分の role
 *  - apps: 自分が開発者のアプリと、そのリリース(どちらも新しいものから)
 *  - pending_releases: 承認待ちのリリース(管理者のときだけ。それ以外は [])
 */
export async function GET(request: Request) {
  const user = await currentUserFromBearer(request);
  if (!user) return jsonError("ログインしてください", 401);
  try {
    // 承認待ちの一覧は、管理者として操作できる人だけ(is_admin() と同じ: 2段階認証を登録していれば aal2 が要る)
    const isAdmin = (await adminStatus(user)) === "ok";
    const body = await withDb(async (trx) => {
      const profile = await trx.selectFrom("profiles").select("role").where("id", "=", user.id).executeTakeFirst();
      const role = profile?.role ?? null;
      const apps = await trx
        .selectFrom("apps")
        .select((eb) => [
          "apps.name",
          "apps.status",
          jsonArrayFrom(
            eb
              .selectFrom("app_releases")
              .select(["app_releases.version_name", "app_releases.status", "app_releases.auto_approved", "app_releases.policy_verdict", "app_releases.created_at"])
              .whereRef("app_releases.app_id", "=", "apps.id")
              .orderBy("app_releases.version_code", "desc"),
          ).as("app_releases"),
        ])
        .where("apps.developer_id", "=", user.id)
        .orderBy("apps.created_at", "desc")
        .execute();
      const pending =
        isAdmin
          ? await trx
              .selectFrom("app_releases")
              .select((eb) => [
                "app_releases.id",
                "app_releases.version_name",
                "app_releases.status",
                "app_releases.policy_findings",
                jsonObjectFrom(
                  eb
                    .selectFrom("apps")
                    .select((eb2) => [
                      "apps.name",
                      jsonObjectFrom(eb2.selectFrom("developers").select("developers.name").whereRef("developers.user_id", "=", "apps.developer_id")).as("developers"),
                    ])
                    .whereRef("apps.id", "=", "app_releases.app_id"),
                ).as("apps"),
              ])
              .where("app_releases.status", "in", ["scanned", "approved"])
              .orderBy("app_releases.created_at", "desc")
              .execute()
          : [];
      return { role, apps, pending_releases: pending };
    });
    return jsonOk(body);
  } catch (e) {
    return internalError(e);
  }
}
