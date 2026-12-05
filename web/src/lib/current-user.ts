import { publicClient, sessionClient } from "./supabase";
import type { DbUser } from "./db";

// ログイン中のユーザーの取り出し口。フェーズ4(Better Auth への移行)では、このファイルの中身だけを置き換える。

export interface CurrentUser extends DbUser {
  email: string | null;
}

/** JWT の aal クレームを読む(署名の確認は getUser が Auth サーバーで済ませている) */
export function aalOf(accessToken: string | undefined): "aal1" | "aal2" {
  try {
    const payload = JSON.parse(Buffer.from((accessToken ?? "").split(".")[1] ?? "", "base64url").toString("utf8"));
    return payload?.aal === "aal2" ? "aal2" : "aal1";
  } catch {
    return "aal1";
  }
}

/** ブラウザのログイン(Cookie)のユーザー。いなければ null */
export async function currentUserFromCookies(): Promise<CurrentUser | null> {
  const supabase = await sessionClient();
  const { data } = await supabase.auth.getUser();
  if (!data.user) return null;
  const { data: session } = await supabase.auth.getSession();
  return { id: data.user.id, email: data.user.email ?? null, aal: aalOf(session.session?.access_token) };
}

/** Authorization: Bearer のユーザー(ストアアプリなど)。いなければ null */
export async function currentUserFromBearer(request: Request): Promise<CurrentUser | null> {
  const token = request.headers.get("authorization")?.match(/^Bearer (.+)$/i)?.[1];
  if (!token) return null;
  const { data } = await publicClient().auth.getUser(token);
  if (!data.user) return null;
  return { id: data.user.id, email: data.user.email ?? null, aal: aalOf(token) };
}

/** Cookie を先に、なければ Bearer を見る */
export async function currentUser(request?: Request): Promise<CurrentUser | null> {
  return (await currentUserFromCookies()) ?? (request ? await currentUserFromBearer(request) : null);
}
