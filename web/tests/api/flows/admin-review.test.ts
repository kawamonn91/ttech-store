import sharp from "sharp";
import { beforeAll, describe, expect, it } from "vitest";
import { api, credential, fixtures, resetFixtures } from "../../support/http";

beforeAll(async () => {
  await resetFixtures();
});

describe("管理者の審査", () => {
  it("承認待ちのリリースを公開できる", async () => {
    const fx = fixtures();
    const r = await api(`/api/admin/releases/${fx.apps.published.pendingReleaseId}/decision`, { method: "POST", persona: "admin", body: { action: "publish" } });
    expect(r.status).toBe(200);
    const app = await api("/api/v1/apps/fx-published");
    expect((app.json.app ?? app.json).latest.versionCode).toBe(2);
  });

  it("公開済みのリリースを却下(取り下げ)できる", async () => {
    const fx = fixtures();
    const r = await api(`/api/admin/releases/${fx.apps.dev2.publishedReleaseId}/decision`, { method: "POST", persona: "admin", body: { action: "unpublish" } });
    expect(r.status).toBe(200);
  });

  it("アプリを停止・再公開でき、停止中は公開の API から見えない", async () => {
    const fx = fixtures();
    expect((await api(`/api/admin/apps/${fx.apps.published.id}/status`, { method: "POST", persona: "admin", body: { status: "suspended" } })).status).toBe(200);
    expect((await api("/api/v1/apps/fx-published")).status).toBe(404);
    expect((await api(`/api/admin/apps/${fx.apps.published.id}/status`, { method: "POST", persona: "admin", body: { status: "published" } })).status).toBe(200);
    expect((await api("/api/v1/apps/fx-published")).status).toBe(200);
  });

  it("公開中のリリースが無いアプリは再公開できない(409)", async () => {
    // 上のテストで fx-dev2 のリリースを取り下げたので、公開中のリリースが無い
    const fx = fixtures();
    expect((await api(`/api/admin/apps/${fx.apps.dev2.id}/status`, { method: "POST", persona: "admin", body: { status: "suspended" } })).status).toBe(200);
    expect((await api(`/api/admin/apps/${fx.apps.dev2.id}/status`, { method: "POST", persona: "admin", body: { status: "published" } })).status).toBe(409);
  });

  it("アプリの停止とリリースの公開・取り下げが監査ログに残る", async () => {
    const r = await api("/api/admin/audit", { persona: "admin" });
    expect(r.status).toBe(200);
    const actions = (r.json.items as { action: string }[]).map((x) => x.action);
    expect(actions).toContain("app.suspended");
    expect(actions).toContain("release.publish");
    expect(actions).toContain("release.unpublish");
  });

  it("管理者はアイコン・スクリーンショットを上げられ(開発者と同じ検査を通して R2 に置く)、スクリーンショットを外せる", async () => {
    const fx = fixtures();
    const id = fx.apps.published.id;
    const bearer = `Bearer ${await credential("admin", "bearer")}`;
    const send = async (kind: string, w: number, h: number) => {
      const form = new FormData();
      form.set("kind", kind);
      const png = await sharp({ create: { width: w, height: h, channels: 3, background: { r: 10, g: 120, b: 200 } } }).png().toBuffer();
      form.set("file", new Blob([new Uint8Array(png)], { type: "image/png" }), "x.png");
      return fetch(`http://127.0.0.1:3100/api/admin/apps/${id}/media`, { method: "POST", body: form, headers: { Authorization: bearer } });
    };

    const icon = await send("icon", 300, 300);
    expect(icon.status).toBe(200);
    const iconPath = (await icon.json()).path as string;
    expect(iconPath).toMatch(new RegExp(`^${id}/icon-[0-9]+[.]png$`));
    const img = await fetch(`http://127.0.0.1:3100/media/app/${iconPath}`);
    expect(img.status).toBe(200);
    expect((await sharp(Buffer.from(await img.arrayBuffer())).metadata()).width).toBe(512);

    const shot = await send("screenshot", 1080, 1920);
    expect(shot.status).toBe(200);
    const shotPath = (await shot.json()).path as string;
    const detail = await api("/api/v1/apps/fx-published");
    const app = detail.json.app ?? detail.json;
    expect(app.iconUrl).toContain(`/media/app/${iconPath}`);
    expect(app.screenshots.some((u: string) => u.endsWith(shotPath))).toBe(true);

    // 検査に通らない画像は 400
    expect((await send("icon", 600, 200)).status).toBe(400);

    const del = await api(`/api/admin/apps/${id}/media`, { method: "DELETE", persona: "admin", body: { path: shotPath } });
    expect(del.status).toBe(200);
    expect((await fetch(`http://127.0.0.1:3100/media/app/${shotPath}`)).status).toBe(404);
  });
});
