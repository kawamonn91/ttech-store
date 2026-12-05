import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readLocalEnv } from "../support/env";
import { resetFixtures } from "../support/http";
import type { Fixtures } from "../support/fixtures";

// 手元のスクリプト(scripts/lib/db.mjs・store-db.mjs)の DB の読み書きを、ローカルの DB で確かめる。
const env = readLocalEnv();
process.env.DATABASE_URL = env.DATABASE_URL;

/* eslint-disable @typescript-eslint/no-explicit-any -- .mjs のモジュールは型を持たない */
let db: any;
let store: any;
let fx: Fixtures;

beforeAll(async () => {
  fx = await resetFixtures();
  db = await import("../../scripts/lib/db.mjs");
  store = await import("../../scripts/lib/store-db.mjs");
});

afterAll(async () => {
  await db?.closeDb();
  await resetFixtures();
});

describe("スクリプトの DB の読み書き", () => {
  it("withService は service_role で動き、トランザクションの外に設定が漏れない", async () => {
    const role = await db.withService(async (c: any) => (await c.query("select current_user as u")).rows[0].u);
    expect(role).toBe("service_role");
  });

  it("失敗したらまとめて取り消す", async () => {
    await expect(
      db.withService(async (c: any) => {
        await store.updateRow(c, "apps", { id: fx.apps.draft.id }, { name: "取り消されるはず" });
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");
    const app = await db.withService((c: any) => store.appBySlug(c, "fx-draft"));
    expect(app.name).toBe("アプリ fx-draft");
  });

  it("slug・パッケージ名・カテゴリで引ける。無い slug は例外", async () => {
    const bySlug = await db.withService((c: any) => store.appBySlug(c, "fx-published", ["id", "name", "screenshots"]));
    expect(bySlug).toEqual({ id: fx.apps.published.id, name: "アプリ fx-published", screenshots: [] });
    const byPackage = await db.withService((c: any) => store.appByPackage(c, fx.apps.published.packageName));
    expect(byPackage).toMatchObject({ id: fx.apps.published.id, slug: "fx-published", status: "published" });
    expect(await db.withService((c: any) => store.appByPackage(c, "no.such.app"))).toBeNull();
    await expect(db.withService((c: any) => store.appBySlug(c, "no-such-app"))).rejects.toThrow("アプリが見つかりません");
    const slug = await db.withService(async (c: any) => (await c.query("select slug from public.categories where id = $1", [fx.categoryId])).rows[0].slug);
    expect(await db.withService((c: any) => store.categoryIdBySlug(c, slug))).toBe(fx.categoryId);
  });

  it("リリースの作成と検査結果の反映(jsonb はオブジェクトのまま、text[] は配列のまま保存される)", async () => {
    const id = randomUUID();
    const appId = fx.apps.draft.id;
    const inserted = await db.withService((c: any) =>
      store.insertRow(c, "app_releases", { id, app_id: appId, apk_key: `apk/${appId}/${id}.apk`, release_notes: "テスト", status: "uploaded" }),
    );
    expect(inserted).toMatchObject({ id, status: "uploaded", release_notes: "テスト" });

    const scan = { packageName: "x", permissions: ["a"], virusTotal: { status: "skipped" } };
    const n = await db.withService((c: any) =>
      store.updateRow(c, "app_releases", { id }, { scan_result: scan, permissions: ["android.permission.INTERNET"], version_code: 7, version_name: "0.7", status: "rejected" }),
    );
    expect(n).toBe(1);
    const row = await db.withService(async (c: any) => (await c.query("select scan_result, permissions, version_code, created_at from public.app_releases where id = $1", [id])).rows[0]);
    expect(row.scan_result).toEqual(scan);
    expect(row.permissions).toEqual(["android.permission.INTERNET"]);
    expect(row.version_code).toBe(7);
    expect(row.created_at).toMatch(/^\d{4}-\d{2}-\d{2}T.*\+00:00$/);
  });

  it("開発者の行は、無ければ作り、あれば何もしない", async () => {
    // あれば何もしない(管理者はすでに開発者の行を持っている)
    const adminId = fx.personas.admin.id;
    await db.withService((c: any) => store.ensureDeveloper(c, adminId));
    // 無ければ作る。名前「T-tech」は一意なので、管理者の行の名前を一時的に変えて確かめ、最後に取り消す
    const rows = await db
      .withService(async (c: any) => {
        await c.query("update public.developers set name = 'tmp' where user_id = $1", [adminId]);
        await store.ensureDeveloper(c, fx.personas.user1.id);
        const r = (await c.query("select name, status from public.developers where user_id = $1", [fx.personas.user1.id])).rows;
        throw Object.assign(new Error("rollback"), { rows: r });
      })
      .catch((e: any) => e.rows);
    expect(rows).toEqual([{ name: "T-tech", status: "approved" }]);
  });

  it("管理者専用アプリとそのリリースの一覧", async () => {
    const apps = await db.withService((c: any) => store.adminOnlyApps(c));
    expect(apps.map((a: any) => a.slug)).toEqual(["fx-admin-only"]);
    const releases = await db.withService((c: any) => store.releasesOf(c, apps[0].id));
    expect(releases[0]).toMatchObject({ id: fx.apps.adminOnly.publishedReleaseId, status: "published" });
  });

  it("一覧に無い列の名前は使えない(SQL に名前を差し込ませない)", async () => {
    await expect(db.withService((c: any) => store.updateRow(c, "apps", { id: fx.apps.draft.id }, { 'name" = 1; --': "x" }))).rejects.toThrow("使えない列");
    await expect(db.withService((c: any) => store.appBySlug(c, "fx-draft", ["id", "password"]))).rejects.toThrow("使えない列");
  });
});
