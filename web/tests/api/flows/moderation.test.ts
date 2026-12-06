import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { beforeAll, describe, expect, it } from "vitest";
import { readLocalEnv } from "../../support/env";
import { api, credential, fixtures, localAuthDriver, resetFixtures } from "../../support/http";

const env = readLocalEnv();
for (const k of ["R2_ACCOUNT_ID", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "R2_BUCKET", "R2_ENDPOINT"]) process.env[k] = env[k];

beforeAll(async () => {
  await resetFixtures();
});

describe("BAN と通報への対応", () => {
  it("BAN するとその人の Cookie は使えなくなり(401)、解除後にログインし直せば戻る", async () => {
    const fx = fixtures();
    await credential("user1", "cookie"); // BAN の前にログインしておく(今持っているセッションの扱いを確かめる)
    const register = () => api("/api/developer/register", { method: "POST", persona: "user1", via: "cookie", body: { name: "BANの確認", acceptTerms: true } });

    expect((await api(`/api/admin/users/${fx.personas.user1.id}/ban`, { method: "POST", persona: "admin", body: { reason: "テスト" } })).status).toBe(200);
    // Auth 側も BAN するので、今持っているセッションも確かめられずに 401 になる
    expect((await register()).status).toBe(401);

    expect((await api(`/api/admin/users/${fx.personas.user1.id}/unban`, { method: "POST", persona: "admin" })).status).toBe(200);
    const fresh = await localAuthDriver().cookie(fx.personas.user1);
    expect((await api("/api/developer/register", { method: "POST", headers: { Cookie: fresh }, body: { name: "BANの確認", acceptTerms: true } })).status).toBe(200);
  });

  it("管理者はBANできない(409)", async () => {
    expect((await api(`/api/admin/users/${fixtures().personas.adminTotp.id}/ban`, { method: "POST", persona: "admin", body: { reason: "" } })).status).toBe(409);
  });

  it("日記の通報が一覧に出て、投稿を消して閉じられる", async () => {
    const fx = fixtures();
    const list = await api("/api/admin/reports", { persona: "admin" });
    expect(list.status).toBe(200);
    expect(JSON.stringify(list.json)).toContain(fx.reports.diaryReportId);

    const act = await api(`/api/admin/reports/diary/${fx.reports.diaryReportId}`, { method: "POST", persona: "admin", body: { action: "delete_content" } });
    expect(act.status).toBe(200);
    const entries = await api("/api/admin/diary/entries", { persona: "admin" });
    expect(JSON.stringify(entries.json)).not.toContain(fx.diary.user1PublicEntryId);
  });

  it("管理者は日記の投稿を直接消せる", async () => {
    const fx = fixtures();
    const r = await api(`/api/admin/diary/entries/${fx.diary.user1PublicEntryId}`, { method: "DELETE", persona: "admin" });
    expect([200, 404]).toContain(r.status); // 上のテストで既に消えていれば 404
  });
});

describe("日記の写真(R2)", () => {
  it("写真つきの投稿を管理者が消すと、R2 の写真も消える。一覧の写真の URL は R2 の署名付き URL", async () => {
    await resetFixtures();
    const r2 = await import("../../../src/lib/r2");
    const entryId = randomUUID();
    const png = new Uint8Array(await sharp({ create: { width: 2, height: 2, channels: 3, background: { r: 10, g: 120, b: 200 } } }).png().toBuffer());
    const up = await api(`/api/v1/diary/photos?entry_id=${entryId}`, {
      method: "POST",
      persona: "user1",
      headers: { "Content-Type": "image/png" },
      body: png,
    });
    expect(up.status).toBe(201);
    const path = (up.json as { path: string }).path;
    const post = await api("/api/v1/diary/entries", { method: "POST", persona: "user1", body: { id: entryId, body: "写真つき", visibility: "public", photo_path: path } });
    expect(post.status).toBe(201);

    const list = await api("/api/admin/diary/entries", { persona: "admin" });
    const row = (list.json as { items?: { id: string; photoUrl: string | null }[] }).items?.find((e) => e.id === entryId);
    expect(row?.photoUrl).toContain(`/media/diary-media/${path}`);

    expect((await api(`/api/admin/diary/entries/${entryId}`, { method: "DELETE", persona: "admin" })).status).toBe(200);
    expect(await r2.getObject(r2.mediaKey("diary-media", path))).toBeNull();
  });
});
