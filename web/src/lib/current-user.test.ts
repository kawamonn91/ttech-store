import { describe, expect, it, vi } from "vitest";

const getUser = vi.fn();
vi.mock("./supabase", () => ({
  publicClient: () => ({ auth: { getUser } }),
  sessionClient: vi.fn(),
}));

import { currentUserFromBearer } from "./current-user";

function jwt(payload: Record<string, unknown>): string {
  return ["e30", Buffer.from(JSON.stringify(payload)).toString("base64url"), "sig"].join(".");
}
function bearer(token: string): Request {
  return new Request("http://localhost/x", { headers: { authorization: `Bearer ${token}` } });
}

describe("currentUserFromBearer", () => {
  it("トークンが無ければ null", async () => {
    expect(await currentUserFromBearer(new Request("http://localhost/x"))).toBeNull();
  });

  it("Auth サーバーが認めなければ null", async () => {
    getUser.mockResolvedValueOnce({ data: { user: null } });
    expect(await currentUserFromBearer(bearer(jwt({ aal: "aal2" })))).toBeNull();
  });

  it("aal2 のトークンなら aal2", async () => {
    getUser.mockResolvedValueOnce({ data: { user: { id: "u1", email: "a@example.test" } } });
    expect(await currentUserFromBearer(bearer(jwt({ aal: "aal2" })))).toEqual({ id: "u1", email: "a@example.test", aal: "aal2" });
  });

  it("aal1 や壊れたトークンなら aal1", async () => {
    getUser.mockResolvedValue({ data: { user: { id: "u1", email: null } } });
    expect((await currentUserFromBearer(bearer(jwt({ aal: "aal1" }))))?.aal).toBe("aal1");
    expect((await currentUserFromBearer(bearer("not-a-jwt")))?.aal).toBe("aal1");
    expect((await currentUserFromBearer(bearer("a.%%%.b")))?.aal).toBe("aal1");
  });
});
