import { asService } from "./db";

/** ログインの情報(Better Auth の表から読む)。マイページと管理画面のユーザーの情報で使う */
export interface AuthUserInfo {
  email: string;
  emailVerified: boolean;
  /** "google"(Google の紐づけがある)か "email" */
  provider: "google" | "email";
  /** 最後にログインした日時(セッションを作った日時の最大)。無ければ null */
  lastSignInAt: string | null;
  /** 確認済みの TOTP があるか */
  totpVerified: boolean;
}

export async function authUserInfo(userId: string): Promise<AuthUserInfo | null> {
  return asService(async (trx) => {
    const user = await trx.selectFrom("ba_user").select(["email", "emailVerified"]).where("id", "=", userId).executeTakeFirst();
    if (!user) return null;
    const google = await trx.selectFrom("ba_account").select("id").where("userId", "=", userId).where("providerId", "=", "google").executeTakeFirst();
    const last = await trx.selectFrom("ba_session").select((eb) => eb.fn.max("createdAt").as("at")).where("userId", "=", userId).executeTakeFirst();
    const totp = await trx.selectFrom("mfa_totp").select("user_id").where("user_id", "=", userId).where("verified_at", "is not", null).executeTakeFirst();
    return {
      email: user.email,
      emailVerified: user.emailVerified,
      provider: google ? "google" : "email",
      lastSignInAt: (last?.at as string | null | undefined) ?? null,
      totpVerified: Boolean(totp),
    };
  });
}
