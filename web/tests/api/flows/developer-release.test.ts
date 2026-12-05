import sharp from "sharp";
import { beforeAll, describe, expect, it } from "vitest";
import { api, fixtures, resetFixtures } from "../../support/http";

beforeAll(async () => {
  await resetFixtures();
});

describe("開発者: アプリを作ってリリースを上げる", () => {
  it("作成 → 掲載内容の更新 → アイコン → リリース → APK の PUT → アップロード済み", async () => {
    const fx = fixtures();
    const dev = { persona: "dev1" as const, via: "cookie" as const };

    const created = await api("/api/developer/apps", { ...dev, method: "POST", body: { packageName: "test.flow.release", name: "流れのアプリ", categoryId: fx.categoryId } });
    expect(created.status).toBe(200);
    const appId = created.json.id as string;
    expect(created.json.slug).toBe("release");

    const patched = await api(`/api/developer/apps/${appId}`, { ...dev, method: "PATCH", body: { shortDesc: "短い説明", description: "詳しい説明" } });
    expect(patched.status).toBe(200);

    const png = await sharp({ create: { width: 512, height: 512, channels: 4, background: { r: 200, g: 80, b: 40, alpha: 1 } } }).png().toBuffer();
    const form = new FormData();
    form.set("kind", "icon");
    form.set("file", new Blob([new Uint8Array(png)], { type: "image/png" }), "icon.png");
    const cookie = (await import("../../support/http")).credential;
    const icon = await fetch(`http://127.0.0.1:3100/api/developer/apps/${appId}/media`, {
      method: "POST", body: form, headers: { Cookie: await cookie("dev1", "cookie") },
    });
    expect(icon.status).toBe(200);
    const iconPath = (await icon.json()).path as string;
    expect(iconPath).toMatch(new RegExp(`^${appId}/icon-\\d+\\.png$`));
    const iconUrl = `${process.env.NEXT_PUBLIC_SUPABASE_URL ?? "http://127.0.0.1:54321"}/storage/v1/object/public/app-media/${iconPath}`;
    expect((await fetch(iconUrl)).status).toBe(200);

    const release = await api(`/api/developer/apps/${appId}/releases`, { ...dev, method: "POST", body: { releaseNotes: "最初の版" } });
    expect(release.status).toBe(200);
    const { releaseId, uploadUrl } = release.json as { releaseId: string; uploadUrl: string };
    expect(new URL(uploadUrl).origin).toBe("http://127.0.0.1:59000");

    const put = await fetch(uploadUrl, { method: "PUT", body: Buffer.from("fake apk bytes") });
    expect(put.status).toBe(200);

    const uploaded = await api(`/api/developer/releases/${releaseId}/uploaded`, { ...dev, method: "POST" });
    // GitHub のトークンが無いので検査の起動はされず、その旨が返る(状態は「アップロード済み」のまま)
    expect(uploaded.status).toBe(200);
    expect(uploaded.json.dispatched).toBe(false);

    // 二重に呼んでも、確定済みの APK は消さずに 409
    const again = await api(`/api/developer/releases/${releaseId}/uploaded`, { ...dev, method: "POST" });
    expect(again.status).toBe(409);

    // 検査がまだなので、運営の承認待ちの一覧にはまだ出ない
    const list = await api("/api/admin/releases", { persona: "admin" });
    expect(list.status).toBe(200);
    expect(JSON.stringify(list.json)).not.toContain(releaseId);
  });
});
