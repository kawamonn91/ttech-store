import { beforeEach, describe, expect, it, vi } from "vitest";

let user: { id: string; email: string | null; aal: "aal1" | "aal2" } | null;
let updated: bigint;

vi.mock("@/lib/current-user", () => ({ currentUserFromCookies: async () => user }));
vi.mock("@/lib/db", async (original) => (await import("@/lib/testing/fake-db")).fakeDbModule(await original()));
import { installFakeDb, type FakeDb } from "@/lib/testing/fake-db";
import { PATCH } from "./route";

let fake: FakeDb;
const call = (body: unknown) => PATCH(new Request("http://localhost/api", { method: "PATCH", body: JSON.stringify(body) }));

beforeEach(() => {
  user = { id: "u1", email: "a@example.com", aal: "aal1" };
  updated = BigInt(1);
  fake = installFakeDb({ results: { "profiles.update": () => ({ numUpdatedRows: updated }) } });
});

describe("PATCH /api/account/profile", () => {
  it("未ログインなら 401", async () => {
    user = null;
    expect((await call({ display_name: "花子" })).status).toBe(401);
    expect(fake.calls).toHaveLength(0);
  });

  it("空・長すぎる名前は 400", async () => {
    expect((await call({ display_name: "   " })).status).toBe(400);
    expect((await call({ display_name: "あ".repeat(61) })).status).toBe(400);
    expect(fake.calls).toHaveLength(0);
  });

  it("本人の権限(asUser)で、前後の空白を除いて保存する", async () => {
    expect((await call({ display_name: "  花子 " })).status).toBe(200);
    const [c] = fake.callsTo("profiles", "update");
    expect(c.role).toBe("user");
    expect(c.user?.id).toBe("u1");
    expect(c.payload).toEqual({ display_name: "花子" });
  });

  it("1行も更新されなければ(BAN 中など)403", async () => {
    updated = BigInt(0);
    expect((await call({ display_name: "花子" })).status).toBe(403);
  });
});
