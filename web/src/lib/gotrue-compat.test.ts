import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { checkChallenge, createChallenge, gotrueError, hashNonce } from "./gotrue-compat";

beforeEach(() => {
  process.env.BETTER_AUTH_SECRET = "test-secret-test-secret-test-secret-0123";
});

describe("TOTP の challenge", () => {
  const now = Date.UTC(2026, 11, 6);

  it("作った本人・同じセッションなら ok", () => {
    const c = createChallenge("u1", "s1", now);
    expect(c.expires_at).toBe(now / 1000 + 300);
    expect(checkChallenge(c.id, "u1", "s1", now)).toBe("ok");
  });

  it("5分を過ぎたら expired", () => {
    const c = createChallenge("u1", "s1", now);
    expect(checkChallenge(c.id, "u1", "s1", now + 301_000)).toBe("expired");
  });

  it("別の人・別のセッションのものは invalid", () => {
    const c = createChallenge("u1", "s1", now);
    expect(checkChallenge(c.id, "u2", "s1", now)).toBe("invalid");
    expect(checkChallenge(c.id, "u1", "s2", now)).toBe("invalid");
  });

  it("中身を書き換えたもの・鍵が違うもの・壊れたものは invalid", () => {
    const c = createChallenge("u1", "s1", now);
    const [, sig] = c.id.split(".");
    const forged = Buffer.from(JSON.stringify({ u: "u1", s: "s1", e: now / 1000 + 99999 })).toString("base64url");
    expect(checkChallenge(`${forged}.${sig}`, "u1", "s1", now)).toBe("invalid");
    process.env.BETTER_AUTH_SECRET = "another-secret-another-secret-another-00";
    expect(checkChallenge(c.id, "u1", "s1", now)).toBe("invalid");
    expect(checkChallenge("garbage", "u1", "s1", now)).toBe("invalid");
    expect(checkChallenge("a.b", "u1", "s1", now)).toBe("invalid");
  });
});

describe("Google の nonce", () => {
  it("元の nonce の SHA-256(16進)にする(アプリが Google に渡した値と同じ)", () => {
    expect(hashNonce("abc")).toBe(createHash("sha256").update("abc").digest("hex"));
    expect(hashNonce("abc")).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("エラーの形", () => {
  it("GoTrue と同じ項目を持つ", async () => {
    const res = gotrueError(400, "invalid_credentials", "違います");
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "invalid_grant", error_description: "違います", msg: "違います", error_code: "invalid_credentials", code: 400 });
  });
});
