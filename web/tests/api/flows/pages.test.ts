import { beforeAll, describe, expect, it } from "vitest";
import { api, resetFixtures } from "../../support/http";

beforeAll(async () => {
  await resetFixtures();
});

describe("ページの表示", () => {
  it.each(["/", "/apps/fx-published"])("%s は 200", async (p) => {
    expect((await api(p)).status).toBe(200);
  });

  it("/admin は未ログインならログイン画面へ転送し、管理者の Cookie なら 200", async () => {
    const anon = await api("/admin");
    expect([302, 303, 307, 308]).toContain(anon.status);
    expect(anon.headers.get("location")).toContain("/admin/login");
    expect((await api("/admin", { persona: "admin", via: "cookie" })).status).toBe(200);
  });

  it("/developer は開発者の Cookie で 200", async () => {
    expect((await api("/developer", { persona: "dev1", via: "cookie" })).status).toBe(200);
  });

  it("/account は一般ユーザーの Cookie で 200", async () => {
    expect((await api("/account", { persona: "user1", via: "cookie" })).status).toBe(200);
  });
});
