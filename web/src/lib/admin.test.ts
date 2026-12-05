import { beforeEach, describe, expect, it, vi } from "vitest";

type User = { id: string; email: string | null; aal: "aal1" | "aal2" };
let cookieUser: User | null;
let bearerUser: User | null;
let status: Record<string, "ok" | "totp_required" | "no">;

vi.mock("./current-user", () => ({
  currentUserFromCookies: async () => cookieUser,
  currentUserFromBearer: async (req: Request) => (req.headers.get("authorization") ? bearerUser : null),
  adminStatus: async (u: User) => status[u.id] ?? "no",
}));
import { requireAdmin } from "./admin";

beforeEach(() => {
  cookieUser = null;
  bearerUser = { id: "u1", email: "a@example.com", aal: "aal1" };
  status = { u1: "ok" };
});

const withAuth = (token?: string) => new Request("http://localhost/api", token ? { headers: { authorization: `Bearer ${token}` } } : {});

describe("requireAdmin", () => {
  it("Cookie のユーザーが管理者ならそちらを使う", async () => {
    cookieUser = { id: "c1", email: "c@example.com", aal: "aal2" };
    status.c1 = "ok";
    const result = await requireAdmin(withAuth("t"));
    expect("admin" in result && result.admin.id).toBe("c1");
  });

  it("Cookie のユーザーが管理者でなければ Bearer を見る", async () => {
    cookieUser = { id: "c1", email: null, aal: "aal1" };
    const result = await requireAdmin(withAuth("t"));
    expect("admin" in result && result.admin).toEqual({ id: "u1", email: "a@example.com" });
  });

  it("Authorization が無ければ 401", async () => {
    const result = await requireAdmin(new Request("http://localhost/api"));
    expect("response" in result && result.response.status).toBe(401);
  });

  it("管理者でなければ 401(totp_required ではない)", async () => {
    status.u1 = "no";
    const result = await requireAdmin(withAuth("t"));
    expect("response" in result && result.response.status).toBe(401);
    if ("response" in result) expect((await result.response.json()).code).toBeUndefined();
  });

  it("2段階認証が済んでいない管理者は 401 totp_required", async () => {
    status.u1 = "totp_required";
    const result = await requireAdmin(withAuth("t"));
    expect("response" in result && (await result.response.json()).code).toBe("totp_required");
  });

  it("request を渡さなければ Cookie だけで判定する", async () => {
    expect("response" in (await requireAdmin())).toBe(true);
  });
});
