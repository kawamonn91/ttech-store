import { beforeAll, describe, expect, it } from "vitest";
import { api, fixtures, resetFixtures } from "../../support/http";

beforeAll(async () => {
  await resetFixtures();
});

async function count(slug: string): Promise<number> {
  const r = await api(`/api/v1/apps/${slug}`);
  return Number((r.json.app ?? r.json).downloadCount);
}

describe("ダウンロード", () => {
  it("署名付き URL と検証用の値を返し、DL 数は端末ごとに1回だけ増える", async () => {
    const fx = fixtures();
    const before = await count("fx-published");
    const id = fx.apps.published.publishedReleaseId!;
    const r1 = await api(`/api/v1/releases/${id}/download`, { method: "POST", body: { deviceId: "download-device-1" } });
    expect(r1.status).toBe(200);
    expect(new URL(r1.json.url).origin).toBe("http://127.0.0.1:59000");
    expect(r1.json.packageName).toBe(fx.apps.published.packageName);
    expect((await fetch(r1.json.url)).status).toBe(200);
    expect(await count("fx-published")).toBe(before + 1);

    const r2 = await api(`/api/v1/releases/${id}/download`, { method: "POST", body: { deviceId: "download-device-1" } });
    expect(r2.status).toBe(200);
    expect(await count("fx-published")).toBe(before + 1);

    await api(`/api/v1/releases/${id}/download`, { method: "POST", body: { deviceId: "download-device-2" } });
    expect(await count("fx-published")).toBe(before + 2);
  });

  it("管理者専用のアプリは、管理者のトークンが無いと 404", async () => {
    const id = fixtures().apps.adminOnly.publishedReleaseId!;
    expect((await api(`/api/v1/releases/${id}/download`, { method: "POST", body: { deviceId: "download-device-1" } })).status).toBe(404);
    expect((await api(`/api/v1/releases/${id}/download`, { method: "POST", persona: "admin", body: { deviceId: "download-device-1" } })).status).toBe(200);
  });
});
