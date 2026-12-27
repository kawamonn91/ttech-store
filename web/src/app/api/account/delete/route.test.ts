import { beforeEach, describe, expect, it, vi } from "vitest";

let sessionUser: { id: string; email: string | null; aal: "aal1" } | null;
let profileRole: string;
let appCount: number;
let deleteFails: boolean;
let r2Keys: string[];
const r2Deleted: string[] = [];

vi.mock("@/lib/current-user", () => ({ currentUserFromCookies: async () => sessionUser }));
vi.mock("@/lib/r2", () => ({
  mediaKey: (bucket: string, path: string) => `media/${bucket}/${path}`,
  listKeys: async () => r2Keys,
  deleteObject: async (k: string) => {
    r2Deleted.push(k);
  },
}));
vi.mock("@/lib/db", async (original) => (await import("@/lib/testing/fake-db")).fakeDbModule(await original()));
import { installFakeDb, type FakeDb } from "@/lib/testing/fake-db";
import { POST } from "./route";

let fake: FakeDb;
beforeEach(() => {
  sessionUser = { id: "user-1", email: "a@example.com", aal: "aal1" };
  profileRole = "user";
  appCount = 0;
  deleteFails = false;
  r2Keys = [];
  r2Deleted.length = 0;
  fake = installFakeDb({
    results: {
      "profiles.select": () => ({ role: profileRole }),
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

  it("管理者アカウントは400で削除しない", async () => {
    profileRole = "admin";
    r2Keys = ["media/diary-media/diary/user-1/a.jpg"];
    const res = await POST();
    expect(res.status).toBe(400);
    expect(deletedIds()).toEqual([]);
    expect(r2Deleted).toEqual([]);
  });

  it("アプリが残っていれば409で削除しない", async () => {
    appCount = 2;
    r2Keys = ["media/diary-media/diary/user-1/a.jpg"];
    const res = await POST();
    expect(res.status).toBe(409);
    expect(deletedIds()).toEqual([]);
    expect(r2Deleted).toEqual([]);
  });

  it("アプリが無ければR2の日記写真と本人のIDで ba_user を消す(profiles 以下は外部キーで消える)", async () => {
    r2Keys = ["media/diary-media/diary/user-1/a.jpg"];
    const res = await POST();
    expect(res.status).toBe(200);
    expect(r2Deleted).toEqual(["media/diary-media/diary/user-1/a.jpg"]);
    expect(deletedIds()).toEqual(["user-1"]);
  });

  it("削除に失敗したら500", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    deleteFails = true;
    const res = await POST();
    expect(res.status).toBe(500);
  });
});
