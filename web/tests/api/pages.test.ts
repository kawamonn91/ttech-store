import { beforeAll, describe, expect, it } from "vitest";
import { api, resetFixtures } from "../support/http";
import type { Fixtures } from "../support/fixtures";
import type { PersonaKey } from "../support/fixtures";

// サーバー側で DB を読む画面(フェーズ1 で Kysely に書き換えたもの)を、ログインした人として開き、
// 200 で返り、DB から読んだ内容が画面に出ていることを確かめる。
let fx: Fixtures;
beforeAll(async () => {
  fx = await resetFixtures();
});

const page = async (path: string, persona: PersonaKey) => {
  const r = await api(path, { persona, via: "cookie" });
  expect(r.status, `${path} as ${persona}`).toBe(200);
  return r.text;
};

describe("サーバー側で DB を読む画面", () => {
  it("マイページ: 自分のプロフィール・自分のアプリ", async () => {
    const html = await page("/account", "dev1");
    expect(html).toContain("アプリ fx-published");
    expect(html).toContain("アプリ fx-draft");
    expect(html).not.toContain("アプリ fx-dev2");
  });

  it("マイページ(管理者): 承認待ちのリリースと管理者専用アプリ", async () => {
    const html = await page("/account", "admin");
    expect(html).toContain("アプリ fx-admin-only");
  });

  it("開発者ダッシュボード: 自分のアプリだけ", async () => {
    const html = await page("/developer", "dev1");
    expect(html).toContain("アプリ fx-published");
    expect(html).not.toContain("アプリ fx-dev2");
  });

  it("アプリの登録画面: カテゴリの選択肢", async () => {
    const html = await page("/developer/apps/new", "dev1");
    expect(html).toContain("<option");
  });

  it("アプリの詳細(開発者): 自分のアプリは開け、他人のアプリは 404", async () => {
    const html = await page(`/developer/apps/${fx.apps.published.id}`, "dev1");
    expect(html).toContain("アプリ fx-published");
    expect(html).toContain("1.0.0");
    const other = await api(`/developer/apps/${fx.apps.dev2.id}`, { persona: "dev1", via: "cookie" });
    expect(other.status).toBe(404);
  });

  it("管理コンソール: アプリ一覧・詳細・新規", async () => {
    const list = await page("/admin", "admin");
    expect(list).toContain("アプリ fx-published");
    expect(list).toContain("アプリ fx-dev2");
    const detail = await page(`/admin/apps/${fx.apps.published.id}`, "admin");
    expect(detail).toContain("test.fixture.fx_published");
    expect(await page("/admin/apps/new", "admin")).toContain("<option");
  });

  it("管理コンソールは、管理者でなければログイン画面へ", async () => {
    const r = await api("/admin", { persona: "dev1", via: "cookie" });
    expect([307, 308]).toContain(r.status);
    expect(r.headers.get("location")).toContain("/admin/login");
  });
});
