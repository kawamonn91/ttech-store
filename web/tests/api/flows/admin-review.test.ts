import { beforeAll, describe, expect, it } from "vitest";
import { api, fixtures, resetFixtures } from "../../support/http";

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

  it("アプリの停止は監査ログに残る(リリースの公開・却下は、今は残らない)", async () => {
    const r = await api("/api/admin/audit", { persona: "admin" });
    expect(r.status).toBe(200);
    const actions = (r.json.items as { action: string }[]).map((x) => x.action);
    expect(actions).toContain("app.suspended");
    expect(actions.some((x) => x.startsWith("release."))).toBe(false);
  });
});
