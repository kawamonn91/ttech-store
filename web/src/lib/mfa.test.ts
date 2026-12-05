import { generate, generateSecret } from "otplib";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { checkCode, decryptSecret, encryptSecret } from "./mfa";

// DB に触れる関数(startEnrollment・verifyCode など)は API テスト(tests/api/auth/)で確かめる
const KEY_A = "a".repeat(64);
const KEY_B = "b".repeat(64);
const NOW = new Date("2026-12-06T00:00:15Z"); // 時間枠の途中(枠の切れ目で揺れないように)

beforeEach(() => {
  process.env.MFA_ENCRYPTION_KEY = KEY_A;
});
afterEach(() => {
  vi.useRealTimers();
});

describe("秘密鍵の暗号化", () => {
  it("暗号化して戻せる。毎回ちがう暗号文になる", () => {
    const a = encryptSecret("JBSWY3DPEHPK3PXP");
    const b = encryptSecret("JBSWY3DPEHPK3PXP");
    expect(a).not.toBe(b);
    expect(a.split(".")).toHaveLength(3);
    expect(decryptSecret(a)).toBe("JBSWY3DPEHPK3PXP");
  });

  it("鍵が違えば戻せない", () => {
    const a = encryptSecret("JBSWY3DPEHPK3PXP");
    process.env.MFA_ENCRYPTION_KEY = KEY_B;
    expect(() => decryptSecret(a)).toThrow();
  });

  it("書き換えられた暗号文は戻せない", () => {
    const [iv, tag, ct] = encryptSecret("JBSWY3DPEHPK3PXP").split(".");
    const flipped = Buffer.from(ct, "base64url");
    flipped[0] ^= 1;
    expect(() => decryptSecret([iv, tag, flipped.toString("base64url")].join("."))).toThrow();
  });

  it("鍵の形がおかしければ例外", () => {
    process.env.MFA_ENCRYPTION_KEY = "short";
    expect(() => encryptSecret("x")).toThrow("MFA_ENCRYPTION_KEY");
  });
});

describe("コードの確認", () => {
  const secret = generateSecret();
  const codeAt = (date: Date) => generate({ secret, epoch: Math.floor(date.getTime() / 1000) });

  it("今のコードは通り、時間枠の番号を返す", async () => {
    vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
    const step = await checkCode(secret, await codeAt(NOW), null);
    expect(step).toBe(Math.floor(NOW.getTime() / 1000 / 30));
  });

  it("同じ時間枠のコードの2回目(afterStep 以下)は通らない", async () => {
    vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
    const code = await codeAt(NOW);
    const step = await checkCode(secret, code, null);
    expect(step).not.toBeNull();
    expect(await checkCode(secret, code, step)).toBeNull();
  });

  it("30秒前のコードは通り、90秒前のコードは通らない", async () => {
    vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
    expect(await checkCode(secret, await codeAt(new Date(NOW.getTime() - 30_000)), null)).not.toBeNull();
    expect(await checkCode(secret, await codeAt(new Date(NOW.getTime() - 90_000)), null)).toBeNull();
  });

  it("6桁の数字でないもの・違う鍵のコードは通らない", async () => {
    vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
    expect(await checkCode(secret, "12345", null)).toBeNull();
    expect(await checkCode(secret, "abcdef", null)).toBeNull();
    const other = generateSecret();
    expect(await checkCode(secret, await generate({ secret: other, epoch: Math.floor(NOW.getTime() / 1000) }), null)).toBeNull();
  });
});
