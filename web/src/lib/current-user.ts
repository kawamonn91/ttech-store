import { headers } from "next/headers";
import { auth } from "./auth";
import { withDb, type DbUser } from "./db";
import { hasVerifiedTotp } from "./mfa";

// ログイン中のユーザーの取り出し口。ログインは Better Auth のセッション(Web は Cookie、アプリは Bearer)。

export interface CurrentUser extends DbUser {
  email: string | null;
  /** Better Auth のセッションの ID(2段階認証で aal2 に上げるときに使う) */
  sessionId?: string;
}

/** Authorization ヘッダから Bearer トークンを取り出す */
export function bearerToken(h: Headers): string | null {
  return h.get("authorization")?.match(/^Bearer\s+(.+)$/i)?.[1]?.trim() || null;
}

/** BAN 中なら true(セッションがあってもログインしていない扱いにする) */
export async function isBanned(userId: string): Promise<boolean> {
  const row = await withDb((trx) => trx.selectFrom("profiles").select("banned_at").where("id", "=", userId).executeTakeFirst());
  return Boolean(row?.banned_at);
}

/** Better Auth のセッション(Cookie か Bearer。どちらを読むかは渡したヘッダーで決まる) */
async function fromBetterAuth(h: Headers): Promise<CurrentUser | null> {
  const found = await auth()
    .api.getSession({ headers: h })
    .catch(() => null);
  if (!found) return null;
  if (await isBanned(found.user.id)) return null;
  const aal = (found.session as { aal?: string }).aal === "aal2" ? "aal2" : "aal1";
  return { id: found.user.id, email: found.user.email ?? null, aal, sessionId: found.session.id };
}

/** ブラウザのログイン(Cookie)のユーザー。いなければ null */
export async function currentUserFromCookies(): Promise<CurrentUser | null> {
  return fromBetterAuth(new Headers(await headers()));
}

/** Authorization: Bearer のユーザー(ストアアプリなど)。いなければ null */
export async function currentUserFromBearer(request: Request): Promise<CurrentUser | null> {
  const token = bearerToken(request.headers);
  if (!token) return null;
  // Bearer だけを見る(同じ要求に Cookie が付いていても、それでログインしたことにしない)
  return fromBetterAuth(new Headers({ authorization: `Bearer ${token}` }));
}

/** Cookie を先に、なければ Bearer を見る */
export async function currentUser(request?: Request): Promise<CurrentUser | null> {
  return (await currentUserFromCookies()) ?? (request ? await currentUserFromBearer(request) : null);
}

/**
 * 管理者として振る舞えるか(DB の is_admin() と同じ決まり): role が admin で BAN されておらず、
 * TOTP を登録済みなら、このセッションが2段階認証済み(aal2)であること。
 * 戻り値: "ok"・"totp_required"(管理者だが aal2 でない)・"no"(管理者でない)
 */
export async function adminStatus(user: CurrentUser): Promise<"ok" | "totp_required" | "no"> {
  const profile = await withDb((trx) => trx.selectFrom("profiles").select(["role", "banned_at"]).where("id", "=", user.id).executeTakeFirst());
  if (profile?.role !== "admin" || profile.banned_at) return "no";
  if (user.aal !== "aal2" && (await hasVerifiedTotp(user.id))) return "totp_required";
  return "ok";
}
