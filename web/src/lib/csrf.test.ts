import { describe, expect, it } from "vitest";
import { isCsrfRejected } from "./csrf";

function req(method: string, headers: Record<string, string>, url = "https://store.kawamonn.com/api/account/delete") {
  return { method, headers: new Headers(headers), url };
}

describe("isCsrfRejected", () => {
  it("GET リクエストは常に通す", () => {
    expect(isCsrfRejected(req("GET", { cookie: "s=1", origin: "https://evil.example", "sec-fetch-site": "cross-site" }))).toBe(false);
  });

  it("Bearer 認証のリクエストは通す", () => {
    expect(isCsrfRejected(req("POST", { authorization: "Bearer tok", cookie: "s=1", origin: "https://evil.example", "sec-fetch-site": "cross-site" }))).toBe(false);
  });

  it("同一オリジンからの Cookie つき POST は通す", () => {
    expect(
      isCsrfRejected(req("POST", { cookie: "s=1", origin: "https://store.kawamonn.com", "sec-fetch-site": "same-origin", host: "store.kawamonn.com" })),
    ).toBe(false);
  });

  it("兄弟サブドメイン（same-site）からの Cookie つき POST を拒否する", () => {
    expect(
      isCsrfRejected(req("POST", { cookie: "s=1", origin: "https://storage.kawamonn.com", "sec-fetch-site": "same-site", host: "store.kawamonn.com" })),
    ).toBe(true);
  });

  it("別サイト（cross-site）からの Cookie つき POST を拒否する", () => {
    expect(isCsrfRejected(req("POST", { cookie: "s=1", "sec-fetch-site": "cross-site" }))).toBe(true);
  });

  it("Sec-Fetch-Site が無くても Origin 不一致を拒否する", () => {
    expect(isCsrfRejected(req("DELETE", { cookie: "s=1", origin: "https://evil.example", host: "store.kawamonn.com" }))).toBe(true);
  });

  it("リバースプロキシ経由の X-Forwarded-Host / Proto を許容する", () => {
    expect(
      isCsrfRejected(
        req(
          "POST",
          {
            cookie: "s=1",
            origin: "https://store.kawamonn.com",
            "sec-fetch-site": "same-origin",
            "x-forwarded-host": "store.kawamonn.com",
            "x-forwarded-proto": "https",
          },
          "http://127.0.0.1:3000/api/account/delete",
        ),
      ),
    ).toBe(false);
  });
});
