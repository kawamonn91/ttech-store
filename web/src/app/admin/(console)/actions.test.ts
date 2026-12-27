import { beforeEach, describe, expect, it, vi } from "vitest";

let adminUser: { id: string; email: string } | null;

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("@/lib/admin", () => ({
  getAdminUser: async () => adminUser,
  ensureAdminDeveloper: async () => {},
}));
vi.mock("@/lib/db", async (original) => (await import("@/lib/testing/fake-db")).fakeDbModule(await original()));
import { installFakeDb, type FakeDb } from "@/lib/testing/fake-db";
import { setFeatured, updateApp } from "./actions";

let fake: FakeDb;
const APP_UUID = "11111111-1111-4111-8111-111111111111";

beforeEach(() => {
  adminUser = { id: "admin-1", email: "admin@example.com" };
  fake = installFakeDb({ results: { "apps.update": () => [] } });
});

describe("admin console actions", () => {
  it("未ログイン時は例外を投げる", async () => {
    adminUser = null;
    await expect(setFeatured(APP_UUID, true)).rejects.toThrow("管理者としてログインしてください");
  });

  it("updateApp は不正な appId を拒否して DB を更新しない", async () => {
    const form = new FormData();
    form.set("name", "テスト");
    const res = await updateApp("not-a-uuid", {}, form);
    expect(res.error).toContain("不正なアプリID");
    expect(fake.callsTo("apps", "update")).toHaveLength(0);
  });

  it("setFeatured は不正な appId を拒否し、正常時は DB を更新する", async () => {
    const bad = await setFeatured("bad-id", true);
    expect(bad.error).toContain("不正なアプリID");
    expect(fake.callsTo("apps", "update")).toHaveLength(0);

    const ok = await setFeatured(APP_UUID, true);
    expect(ok).toEqual({});
    expect(fake.callsTo("apps", "update")).toHaveLength(1);
  });
});
