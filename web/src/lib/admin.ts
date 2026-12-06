import { adminStatus, currentUserFromBearer, currentUserFromCookies } from "./current-user";
import { asService } from "./db";
import { jsonError } from "./http";

export interface AdminUser {
  id: string;
  email: string | undefined;
}

/** ログイン中かつ管理者として振る舞えるユーザー(Cookie)を返す。それ以外は null(決まりは current-user.ts の adminStatus) */
export async function getAdminUser(): Promise<AdminUser | null> {
  const user = await currentUserFromCookies();
  if (!user || (await adminStatus(user)) !== "ok") return null;
  return { id: user.id, email: user.email ?? undefined };
}

/**
 * 管理用 Route Handler の入口。管理者でなければエラーレスポンスを返す。
 * これを通った後にだけ service_role の権限(asService)を使うこと。
 *
 * Web管理コンソール(Cookie)に加えて、Storeアプリ(ネイティブ)からの
 * `Authorization: Bearer <access_token>` ヘッダーでの呼び出しにも対応する。
 * 管理者がTOTP(2段階認証)を設定済みの場合、Bearer でも aal2 のセッションでなければ許可しない。
 * ストアアプリ側は `code: "totp_required"` を見てTOTPコード入力→ /api/v1/auth/factors/:id/verify で
 * aal2 にしてから再試行する。
 */
export async function requireAdmin(request?: Request): Promise<{ admin: AdminUser } | { response: Response }> {
  const cookieUser = await currentUserFromCookies();
  if (cookieUser && (await adminStatus(cookieUser)) === "ok") return { admin: { id: cookieUser.id, email: cookieUser.email ?? undefined } };

  const bearerUser = request ? await currentUserFromBearer(request) : null;
  if (bearerUser) {
    const status = await adminStatus(bearerUser);
    if (status === "ok") return { admin: { id: bearerUser.id, email: bearerUser.email ?? undefined } };
    if (status === "totp_required") return { response: jsonError("2段階認証が必要です", 401, { code: "totp_required" }) };
  }
  return { response: jsonError("管理者としてログインしてください", 401) };
}

/**
 * 管理者自身を「承認済み開発者」として登録しておく(apps.developer_id の参照先になるため)。
 * 最初は自分のアプリしか載せないので、管理者=開発者として扱う。
 */
export async function ensureAdminDeveloper(admin: AdminUser): Promise<void> {
  await asService(async (trx) => {
    const existing = await trx.selectFrom("developers").select("user_id").where("user_id", "=", admin.id).executeTakeFirst();
    if (existing) return;
    await trx
      .insertInto("developers")
      .values({
        user_id: admin.id,
        name: "T-tech",
        contact_email: admin.email ?? "",
        status: "approved",
        verified_at: new Date().toISOString(),
      })
      .execute();
  });
}
