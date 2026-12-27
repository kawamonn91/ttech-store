import type { Fixtures } from "../support/fixtures";

/** 権限の表の人物。otherDev は dev1 のアプリに対して dev2 が呼ぶ */
export const ROLES = ["anon", "user", "banned", "dev", "otherDev", "admin", "adminAal1", "adminAal2"] as const;
export type Role = (typeof ROLES)[number];

export interface MatrixRow {
  key: string;                 // 期待値の表(authz-expected.ts)を引くための名前
  route: string;               // "src/app/api" からのパス。例: "admin/apps/[id]/status"
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  via: "bearer" | "cookie";    // その API がどちらでログインを受け付けるか
  path: (fx: Fixtures) => string;
  body?: (fx: Fixtures) => unknown;
  /** icon: multipart で送る(開発者のアイコンの追加)。rawPng: 本文を PNG そのものにする(日記の写真) */
  form?: "icon" | "rawPng";
  destructive?: boolean;       // 呼ぶとデータが変わるなら true(前に resetFixtures する)
  /** 人物ごとに作り直す(前の人物の呼び出しで、次の人物がログインできなくなる行。アカウント削除) */
  resetEach?: boolean;
  /** 覚えておいたログインを使わず、毎回ログインし直す(呼ぶとセッションが消える行。ログアウト) */
  freshLogin?: boolean;
  expect: Partial<Record<Role, number>>;
}

// 期待値は「今の実装の動き」を記録したもの(RECORD_MATRIX=1 で流して確かめ、authz-expected.ts に書いた)
import { EXPECTED } from "./authz-expected";

type Rest = Omit<MatrixRow, "key" | "route" | "method" | "via" | "expect">;

function row(route: string, method: MatrixRow["method"], via: MatrixRow["via"], rest: Rest, variant = ""): MatrixRow {
  const key = `${method} ${route} ${via}${variant ? ` ${variant}` : ""}`;
  return { key, route, method, via, ...rest, expect: EXPECTED[key] ?? {} };
}

/** 管理 API は Cookie と Bearer の両方で受け付ける(requireAdmin)ので、2行ずつ作る */
function adminRows(route: string, method: MatrixRow["method"], rest: Rest): MatrixRow[] {
  return [row(route, method, "bearer", rest), row(route, method, "cookie", rest)];
}

export const MATRIX: MatrixRow[] = [
  // ---------------------------------------------------------------- アカウント
  row("account/delete", "POST", "cookie", { path: () => "/api/account/delete", destructive: true, resetEach: true }),
  row("account/profile", "PATCH", "cookie", { path: () => "/api/account/profile", body: () => ({ display_name: "権限の表" }), destructive: true }),

  // ---------------------------------------------------------------- 管理
  ...adminRows("admin/apps", "GET", { path: () => "/api/admin/apps" }),
  ...adminRows("admin/apps/[id]/media", "POST", { path: (fx) => `/api/admin/apps/${fx.apps.published.id}/media`, form: "icon", destructive: true }),
  ...adminRows("admin/apps/[id]/media", "DELETE", { path: (fx) => `/api/admin/apps/${fx.apps.published.id}/media`, body: (fx) => ({ path: `${fx.apps.published.id}/screenshot-1.png` }), destructive: true }),
  ...adminRows("admin/apps/[id]/releases", "POST", { path: (fx) => `/api/admin/apps/${fx.apps.adminOnly.id}/releases`, body: () => ({ releaseNotes: "" }), destructive: true }),
  ...adminRows("admin/apps/[id]/status", "POST", { path: (fx) => `/api/admin/apps/${fx.apps.dev2.id}/status`, body: () => ({ status: "suspended" }), destructive: true }),
  ...adminRows("admin/audit", "GET", { path: () => "/api/admin/audit" }),
  ...adminRows("admin/developers", "GET", { path: () => "/api/admin/developers" }),
  ...adminRows("admin/developers/[userId]", "POST", { path: (fx) => `/api/admin/developers/${fx.personas.dev2.id}`, body: () => ({ status: "suspended" }), destructive: true }),
  ...adminRows("admin/diary/entries", "GET", { path: () => "/api/admin/diary/entries" }),
  ...adminRows("admin/diary/entries/[id]", "DELETE", { path: (fx) => `/api/admin/diary/entries/${fx.diary.user1PublicEntryId}`, destructive: true, resetEach: true }),
  ...adminRows("admin/overview", "GET", { path: () => "/api/admin/overview" }),
  ...adminRows("admin/private-apps", "GET", { path: () => "/api/admin/private-apps" }),
  ...adminRows("admin/private-apps/[releaseId]/download", "POST", { path: (fx) => `/api/admin/private-apps/${fx.apps.adminOnly.publishedReleaseId}/download` }),
  ...adminRows("admin/releases", "GET", { path: () => "/api/admin/releases" }),
  ...adminRows("admin/releases/[id]/decision", "POST", { path: (fx) => `/api/admin/releases/${fx.apps.published.pendingReleaseId}/decision`, body: () => ({ action: "reject" }), destructive: true }),
  ...adminRows("admin/releases/[id]/uploaded", "POST", { path: (fx) => `/api/admin/releases/${fx.apps.published.pendingReleaseId}/uploaded`, destructive: true }),
  ...adminRows("admin/reports", "GET", { path: () => "/api/admin/reports" }),
  ...adminRows("admin/reports/[kind]/[id]", "POST", { path: (fx) => `/api/admin/reports/diary/${fx.reports.diaryReportId}`, body: () => ({ action: "dismiss" }), destructive: true }),
  ...adminRows("admin/reviews/[id]", "POST", { path: (fx) => `/api/admin/reviews/${fx.reviewId}`, body: () => ({ status: "hidden" }), destructive: true }),
  ...adminRows("admin/users", "GET", { path: () => "/api/admin/users" }),
  ...adminRows("admin/users/[id]", "GET", { path: (fx) => `/api/admin/users/${fx.personas.user1.id}` }),
  ...adminRows("admin/users/[id]/ban", "POST", { path: (fx) => `/api/admin/users/${fx.personas.user3.id}/ban`, body: () => ({ reason: "テスト" }), destructive: true }),
  ...adminRows("admin/users/[id]/unban", "POST", { path: (fx) => `/api/admin/users/${fx.personas.banned.id}/unban`, destructive: true }),

  // ---------------------------------------------------------------- 開発者(Cookie のみ)
  row("developer/apps", "POST", "cookie", { path: () => "/api/developer/apps", body: () => ({ packageName: "test.matrix.newapp", name: "表のアプリ" }), destructive: true, resetEach: true }),
  row("developer/apps/[id]", "PATCH", "cookie", { path: (fx) => `/api/developer/apps/${fx.apps.published.id}`, body: () => ({ name: "名前を変えた" }), destructive: true }),
  row("developer/apps/[id]/media", "POST", "cookie", { path: (fx) => `/api/developer/apps/${fx.apps.published.id}/media`, form: "icon", destructive: true }),
  row("developer/apps/[id]/media", "DELETE", "cookie", { path: (fx) => `/api/developer/apps/${fx.apps.published.id}/media`, body: (fx) => ({ path: `${fx.apps.published.id}/screenshot-1.png` }), destructive: true }),
  row("developer/apps/[id]/releases", "POST", "cookie", { path: (fx) => `/api/developer/apps/${fx.apps.published.id}/releases`, body: () => ({ releaseNotes: "" }), destructive: true }),
  row("developer/apps/[id]/visibility", "POST", "cookie", { path: (fx) => `/api/developer/apps/${fx.apps.published.id}/visibility`, body: () => ({ visible: false }), destructive: true }),
  row("developer/register", "POST", "cookie", { path: () => "/api/developer/register", body: () => ({ name: "表の開発者", acceptTerms: true }), destructive: true }),
  row("developer/releases/[id]/uploaded", "POST", "cookie", { path: (fx) => `/api/developer/releases/${fx.apps.published.pendingReleaseId}/uploaded`, destructive: true }),

  // ---------------------------------------------------------------- 内部(署名つきの呼び出しは flows/internal.test.ts)
  row("internal/notify", "POST", "bearer", { path: () => "/api/internal/notify", body: (fx) => ({ kind: "diary_report", id: fx.reports.diaryReportId }) }),
  row("internal/releases/[id]/scan", "POST", "bearer", { path: (fx) => `/api/internal/releases/${fx.apps.published.pendingReleaseId}/scan`, body: () => ({}) }),

  // ---------------------------------------------------------------- 日記アプリ(Bearer のみ)
  row("v1/diary/account", "DELETE", "bearer", { path: () => "/api/v1/diary/account", destructive: true, resetEach: true }),
  row("v1/diary/blocks", "GET", "bearer", { path: () => "/api/v1/diary/blocks" }),
  row("v1/diary/blocks", "POST", "bearer", { path: () => "/api/v1/diary/blocks", body: (fx) => ({ user_id: fx.personas.user4.id }), destructive: true }),
  row("v1/diary/blocks/[userId]", "DELETE", "bearer", { path: (fx) => `/api/v1/diary/blocks/${fx.personas.user5.id}`, destructive: true }),
  row("v1/diary/entries", "GET", "bearer", { path: () => "/api/v1/diary/entries?scope=timeline" }),
  row("v1/diary/entries", "POST", "bearer", { path: () => "/api/v1/diary/entries", body: () => ({ id: crypto.randomUUID(), body: "権限の表", visibility: "public" }), destructive: true }),
  row("v1/diary/entries", "PUT", "bearer", { path: () => "/api/v1/diary/entries", body: () => [{ id: crypto.randomUUID(), entry_date: "2026-01-01", body: "復元", visibility: "private" }], destructive: true }),
  row("v1/diary/entries/[id]", "DELETE", "bearer", { path: (fx) => `/api/v1/diary/entries/${fx.diary.user1PublicEntryId}`, destructive: true }),
  row("v1/diary/friendships", "GET", "bearer", { path: () => "/api/v1/diary/friendships" }),
  row("v1/diary/friendships", "POST", "bearer", { path: () => "/api/v1/diary/friendships", body: (fx) => ({ addressee_id: fx.personas.user4.id }), destructive: true, resetEach: true }),
  row("v1/diary/friendships/[id]", "PATCH", "bearer", { path: (fx) => `/api/v1/diary/friendships/${fx.diary.user1User2FriendshipId}`, body: () => ({ status: "declined" }), destructive: true }),
  row("v1/diary/friendships/[id]", "DELETE", "bearer", { path: (fx) => `/api/v1/diary/friendships/${fx.diary.user1User2FriendshipId}`, destructive: true }),
  row("v1/diary/me", "GET", "bearer", { path: () => "/api/v1/diary/me" }),
  row("v1/diary/photos", "POST", "bearer", { path: () => `/api/v1/diary/photos?entry_id=${crypto.randomUUID()}`, form: "rawPng" }),
  row("v1/diary/photos/[...path]", "GET", "bearer", { path: (fx) => `/api/v1/diary/photos/diary/${fx.personas.user1.id}/${fx.diary.user1PublicEntryId}.png` }),
  row("v1/diary/profiles", "GET", "bearer", { path: (fx) => `/api/v1/diary/profiles?ids=${fx.personas.user1.id},${fx.personas.user2.id}` }),
  row("v1/diary/reports", "POST", "bearer", { path: () => "/api/v1/diary/reports", body: (fx) => ({ entry_id: fx.diary.user1PublicEntryId, reason: "spam" }), destructive: true }),
  row("v1/me/account", "GET", "bearer", { path: () => "/api/v1/me/account" }),

  // ---------------------------------------------------------------- アプリ向けのログイン(GoTrue と同じ形。中身は Better Auth)
  // token・signup は未ログインで使う口。本文が空なら、誰が呼んでも 400
  row("v1/auth/token", "POST", "bearer", { path: () => "/api/v1/auth/token?grant_type=password", body: () => ({}) }),
  row("v1/auth/signup", "POST", "bearer", { path: () => "/api/v1/auth/signup", body: () => ({}) }),
  row("v1/auth/logout", "POST", "bearer", { path: () => "/api/v1/auth/logout", freshLogin: true }),
  row("v1/auth/user", "GET", "bearer", { path: () => "/api/v1/auth/user" }),
  row("v1/auth/factors", "POST", "bearer", { path: () => "/api/v1/auth/factors", body: () => ({ factor_type: "totp" }), destructive: true }),
  // 2段階認証の登録の ID はユーザーの ID。TOTP の管理者の ID で呼び、本人だけが 404 以外になることを見る
  row("v1/auth/factors/[id]/challenge", "POST", "bearer", { path: (fx) => `/api/v1/auth/factors/${fx.personas.adminTotp.id}/challenge` }),
  row("v1/auth/factors/[id]/verify", "POST", "bearer", { path: (fx) => `/api/v1/auth/factors/${fx.personas.adminTotp.id}/verify`, body: () => ({ challenge_id: "x.y", code: "000000" }) }),
  // 解除は TOTP の管理者の登録を消してしまうので、誰のものでもない ID で呼ぶ(aal の確かめは tests/api/flows/auth.test.ts)
  row("v1/auth/factors/[id]", "DELETE", "bearer", { path: () => "/api/v1/auth/factors/00000000-0000-4000-8000-000000000000" }),

  // ---------------------------------------------------------------- 公開
  row("v1/apps", "GET", "bearer", { path: () => "/api/v1/apps" }),
  row("v1/apps/[slug]", "GET", "bearer", { path: () => "/api/v1/apps/fx-published" }),
  row("v1/apps/[slug]", "GET", "bearer", { path: () => "/api/v1/apps/fx-draft" }, "draft"),
  row("v1/categories", "GET", "bearer", { path: () => "/api/v1/categories" }),
  row("v1/home", "GET", "bearer", { path: () => "/api/v1/home" }),
  row("v1/index", "GET", "bearer", { path: () => "/api/v1/index" }),
  row("v1/releases/[id]/download", "POST", "bearer", { path: (fx) => `/api/v1/releases/${fx.apps.published.publishedReleaseId}/download`, body: () => ({ deviceId: "matrix-device-0001" }) }),
  row("v1/releases/[id]/download", "POST", "bearer", { path: (fx) => `/api/v1/releases/${fx.apps.adminOnly.publishedReleaseId}/download`, body: () => ({ deviceId: "matrix-device-0001" }) }, "adminOnly"),
];

