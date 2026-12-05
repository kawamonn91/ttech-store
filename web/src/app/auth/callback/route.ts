import type { NextRequest } from "next/server";
import { safeNextPath } from "@/lib/redirect";

/**
 * このサイトの中のパスへ転送する。転送先は相対パスで返す(ブラウザは今いるサイトを基準に解釈する)。
 * request.nextUrl のオリジンは、Next.js が待ち受けているアドレス(本番では localhost:3200)になり、
 * トンネルの外から見た https://store.kawamonn.com にはならないので、使わない。
 */
function redirectTo(path: string): Response {
  return new Response(null, { status: 307, headers: { Location: path } });
}

/**
 * 古い戻り先(Supabase の頃の Google のログイン・メール確認のリンク)。
 * ログインは Better Auth(/api/auth/callback/google・/api/auth/verify-email)が受けるので、ここは next へ転送するだけ。
 */
export async function GET(request: NextRequest) {
  const { searchParams } = request.nextUrl;
  if (searchParams.get("error")) return redirectTo("/login?error=auth");
  return redirectTo(safeNextPath(searchParams.get("next"), "/account"));
}
