import { beforeEach, describe, expect, it, vi } from "vitest";

let sessionUser: { id: string; email: string | null; aal: "aal1" } | null;
let appCount: number;
let deleteFails: boolean;

vi.mock("@/lib/current-user", () => ({ currentUserFromCookies: async () => sessionUser }));
vi.mock("@/lib/db", async (original) => (await import("@/lib/testing/fake-db")).fakeDbModule(await original()));
import { installFakeDb, type FakeDb } from "@/lib/testing/fake-db";
import { POST } from "./route";

let fake: FakeDb;
beforeEach(() => {
  sessionUser = { id: "user-1", email: "a@example.com", aal: "aal1" };
  appCount = 0;
  deleteFails = false;
  fake = installFakeDb({
    results: {
      "apps.select": () => ({ count: appCount }),
      "ba_user.delete": () => {
        if (deleteFails) throw new Error("boom");
        return [];
      },
    },
  });
});

const deletedIds = () => fake.callsTo("ba_user", "delete").flatMap((c) => c.chain.filter(([m]) => m === "where").map(([, a]) => a[2]));

describe("POST /api/account/delete", () => {
  it("未ログインなら401", async () => {
    sessionUser = null;
    const res = await POST();
    expect(res.status).toBe(401);
    expect(deletedIds()).toEqual([]);
  });

  it("アプリが残っていれば409で削除しない", async () => {
    appCount = 2;
    const res = await POST();
    expect(res.status).toBe(409);
    expect(deletedIds()).toEqual([]);
  });

  it("アプリが無ければ本人のIDで ba_user を消す(profiles 以下は外部キーで消える)", async () => {
    const res = await POST();
    expect(res.status).toBe(200);
    expect(deletedIds()).toEqual(["user-1"]);
  });

  it("削除に失敗したら500", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    deleteFails = true;
    const res = await POST();
    expect(res.status).toBe(500);
  });
});
