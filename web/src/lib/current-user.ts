import { headers } from "next/headers";
import { auth } from "./auth";
import { asService, type DbUser } from "./db";
import { env } from "./env";
import { hasVerifiedTotp } from "./mfa";
import { publicClient, sessionClient } from "./supabase";

// ログイン中のユーザーの取り出し口。ログインは Better Auth のセッション(Web は Cookie、アプリは Bearer)。
// 移行の途中だけ(LEGACY_SUPABASE_AUTH=1)、古い版のアプリの Supabase Auth のトークンも受け付ける(4-14 で切る。フェーズ6で消す)。

export interface CurrentUser extends DbUser {
  email: string | null;
  /** Better Auth のセッションの ID(2段階認証で aal2 に上げるときに使う)。古い Supabase のトークンのときは無い */
  sessionId?: string;
}

/** JWT の aal クレームを読む(古い Supabase のトークン用。署名の確認は getUser が Auth サーバーで済ませている) */
export function aalOf(accessToken: string | undefined): "aal1" | "aal2" {
  try {
    const payload = JSON.parse(Buffer.from((accessToken ?? "").split(".")[1] ?? "", "base64url").toString("utf8"));
    return payload?.aal === "aal2" ? "aal2" : "aal1";
  } catch {
    return "aal1";
  }
}

/** BAN 中なら true(セッションがあってもログインしていない扱いにする) */
async function isBanned(userId: string): Promise<boolean> {
  const row = await asService((trx) => trx.selectFrom("profiles").select("banned_at").where("id", "=", userId).executeTakeFirst());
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

async function legacyFromCookies(): Promise<CurrentUser | null> {
  const supabase = await sessionClient();
  const { data } = await supabase.auth.getUser();
  if (!data.user) return null;
  // 切り替えのあとの BAN は Better Auth のセッションを消すだけで、Supabase のトークンは無効にならない。ここで断る
  if (await isBanned(data.user.id)) return null;
  const { data: session } = await supabase.auth.getSession();
  return { id: data.user.id, email: data.user.email ?? null, aal: aalOf(session.session?.access_token) };
}

async function legacyFromBearer(token: string): Promise<CurrentUser | null> {
  const { data } = await publicClient().auth.getUser(token);
  if (!data.user) return null;
  if (await isBanned(data.user.id)) return null;
  return { id: data.user.id, email: data.user.email ?? null, aal: aalOf(token) };
}

/** ブラウザのログイン(Cookie)のユーザー。いなければ null */
export async function currentUserFromCookies(): Promise<CurrentUser | null> {
  const user = await fromBetterAuth(new Headers(await headers()));
  if (user) return user;
  if (!env.legacySupabaseAuth()) return null;
  return legacyFromCookies().catch(() => null);
}

/** Authorization: Bearer のユーザー(ストアアプリなど)。いなければ null */
export async function currentUserFromBearer(request: Request): Promise<CurrentUser | null> {
  const token = request.headers.get("authorization")?.match(/^Bearer (.+)$/i)?.[1];
  if (!token) return null;
  // Bearer だけを見る(同じ要求に Cookie が付いていても、それでログインしたことにしない)
  const user = await fromBetterAuth(new Headers({ authorization: `Bearer ${token}` }));
  if (user) return user;
  if (!env.legacySupabaseAuth()) return null;
  return legacyFromBearer(token).catch(() => null);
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
  const profile = await asService((trx) => trx.selectFrom("profiles").select(["role", "banned_at"]).where("id", "=", user.id).executeTakeFirst());
  if (profile?.role !== "admin" || profile.banned_at) return "no";
  if (user.aal !== "aal2" && (await hasVerifiedTotp(user.id))) return "totp_required";
  return "ok";
}
