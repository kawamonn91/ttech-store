import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import { GET } from "./route";

// 本番では、Next.js が待ち受けているアドレス(localhost)でリクエストが届く
const call = (query: string) => GET(new NextRequest(`http://localhost:3200/auth/callback${query}`));

// ログインは Better Auth の /api/auth/callback/google が受ける。ここは古いリンクのために next へ転送するだけ
describe("GET /auth/callback", () => {
  it("next へ相対パスで転送する(localhost のオリジンを付けない)", async () => {
    const res = await call("?code=abc&next=%2Fdeveloper%2Fapps%2Fnew");
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe("/developer/apps/new");
  });

  it("next が無ければマイページへ", async () => {
    expect((await call("")).headers.get("location")).toBe("/account");
  });

  it("サイトの外を指す next は使わない", async () => {
    for (const next of ["//evil.example", "https://evil.example/", "/\\evil.example"]) {
      expect((await call(`?next=${encodeURIComponent(next)}`)).headers.get("location"), next).toBe("/account");
    }
  });

  it("error が付いていたらログイン画面へ", async () => {
    expect((await call("?error=access_denied&next=/developer")).headers.get("location")).toBe("/login?error=auth");
  });
});
