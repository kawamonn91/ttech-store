import { beforeEach, describe, expect, it, vi } from "vitest";

const getSession = vi.fn();
let banned: Set<string>;
let verifiedTotp: Set<string>;
let profiles: Record<string, { role: string; banned_at: string | null }>;

vi.mock("./auth", () => ({ auth: () => ({ api: { getSession } }) }));
vi.mock("./mfa", () => ({ hasVerifiedTotp: async (id: string) => verifiedTotp.has(id) }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("./db", () => ({
  asService: async (fn: (trx: unknown) => unknown) => {
    let id = "";
    const q = {
      selectFrom: () => q,
      select: () => q,
      where: (_c: string, _o: string, v: string) => ((id = v), q),
      executeTakeFirst: async () => profiles[id] ?? (banned.has(id) ? { banned_at: "2026-01-01" } : { banned_at: null }),
    };
    return fn(q);
  },
}));

import { adminStatus, currentUserFromBearer, currentUserFromCookies } from "./current-user";

function jwt(payload: Record<string, unknown>): string {
  return ["e30", Buffer.from(JSON.stringify(payload)).toString("base64url"), "sig"].join(".");
}
function bearer(token: string): Request {
  return new Request("http://localhost/x", { headers: { authorization: `Bearer ${token}`, cookie: "x=1" } });
}
const session = (id: string, aal?: string) => ({ user: { id, email: `${id}@example.test` }, session: { id: `s-${id}`, aal } });

beforeEach(() => {
  getSession.mockReset();
  getSession.mockResolvedValue(null);
  banned = new Set();
  verifiedTotp = new Set();
  profiles = {};
});

describe("currentUserFromBearer(Better Auth)", () => {
  it("トークンが無ければ null", async () => {
    expect(await currentUserFromBearer(new Request("http://localhost/x"))).toBeNull();
    expect(getSession).not.toHaveBeenCalled();
  });

  it("セッションがあればユーザーと aal とセッションの ID を返す。Cookie は渡さない", async () => {
    getSession.mockResolvedValueOnce(session("u1", "aal2"));
    expect(await currentUserFromBearer(bearer("tok"))).toEqual({ id: "u1", email: "u1@example.test", aal: "aal2", sessionId: "s-u1" });
    const h: Headers = getSession.mock.calls[0][0].headers;
    expect(h.get("authorization")).toBe("Bearer tok");
    expect(h.get("cookie")).toBeNull();
  });

  it("aal が無いセッションは aal1", async () => {
    getSession.mockResolvedValueOnce(session("u1"));
    expect((await currentUserFromBearer(bearer("tok")))?.aal).toBe("aal1");
  });

  it("BAN 中なら null", async () => {
    banned.add("u1");
    getSession.mockResolvedValueOnce(session("u1", "aal2"));
    expect(await currentUserFromBearer(bearer("tok"))).toBeNull();
  });

  it("Better Auth のセッションが無ければ、古い Supabase の形のトークンでも null", async () => {
    expect(await currentUserFromBearer(bearer(jwt({ sub: "u1", aal: "aal2" })))).toBeNull();
  });
});

describe("currentUserFromCookies", () => {
  it("Better Auth のセッションがあればユーザーを返し、無ければ null", async () => {
    expect(await currentUserFromCookies()).toBeNull();
    getSession.mockResolvedValue(session("u1", "aal1"));
    expect(await currentUserFromCookies()).toMatchObject({ id: "u1", aal: "aal1", sessionId: "s-u1" });
  });
});

describe("adminStatus", () => {
  const u = (aal: "aal1" | "aal2") => ({ id: "a1", email: null, aal });

  it("管理者でない・BAN 中なら no", async () => {
    profiles.a1 = { role: "user", banned_at: null };
    expect(await adminStatus(u("aal2"))).toBe("no");
    profiles.a1 = { role: "admin", banned_at: "2026-01-01" };
    expect(await adminStatus(u("aal2"))).toBe("no");
  });

  it("TOTP 未登録の管理者は aal1 でも ok", async () => {
    profiles.a1 = { role: "admin", banned_at: null };
    expect(await adminStatus(u("aal1"))).toBe("ok");
  });

  it("TOTP 登録済みの管理者は aal1 なら totp_required、aal2 なら ok", async () => {
    profiles.a1 = { role: "admin", banned_at: null };
    verifiedTotp.add("a1");
    expect(await adminStatus(u("aal1"))).toBe("totp_required");
    expect(await adminStatus(u("aal2"))).toBe("ok");
  });
});
