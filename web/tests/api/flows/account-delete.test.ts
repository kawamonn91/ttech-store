import { beforeAll, describe, expect, it } from "vitest";
import { api, fixtures, localAuthDriver, resetFixtures } from "../../support/http";

beforeAll(async () => {
  await resetFixtures();
});

describe("アカウントの削除", () => {
  it("本人が削除すると、もうログインできない", async () => {
    const r = await api("/api/account/delete", { method: "POST", persona: "deletable", via: "cookie" });
    expect(r.status).toBe(200);
    await expect(localAuthDriver().bearer(fixtures().personas.deletable)).rejects.toThrow(/400/);
  });

  it("アプリを持っている開発者は削除できない(409)", async () => {
    const r = await api("/api/account/delete", { method: "POST", persona: "dev1", via: "cookie" });
    expect(r.status).toBe(409);
  });
});
