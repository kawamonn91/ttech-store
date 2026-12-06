import { NextResponse, type NextRequest } from "next/server";
import { isCsrfRejected } from "@/lib/csrf";

export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  // Webhook・OAuth コールバックは対象外
  if (pathname.startsWith("/api/internal/") || pathname.startsWith("/api/auth/callback/")) {
    return NextResponse.next();
  }
  if (isCsrfRejected(request)) {
    return NextResponse.json({ error: "不正な送信元からのリクエストです" }, { status: 403, headers: { "Cache-Control": "no-store" } });
  }
  return NextResponse.next();
}

export const config = {
  matcher: ["/api/:path*"],
};
