import { jsonObjectFrom } from "kysely/helpers/postgres";
import { sanitizeQuery } from "./catalog";
import { asService, clampPage, displayNames, sql, type Db } from "./db";
import type { DB } from "./db/schema";
import { ModerationError } from "./moderation";
import type { Finding } from "./policy";
import { headObject, mediaKey, presignDownload } from "./r2";
import { serviceClient } from "./supabase";

/**
 * 管理アプリ向けの読み取り。サーバーの権限(asService)で読むので、
 * 呼び出し側が requireAdmin を通っていること。返す形はそのまま管理アプリのJSONになる。
 */

const PHOTO_URL_TTL_SECONDS = 600;

const iso = (daysAgo: number) => new Date(Date.now() - daysAgo * 86_400_000).toISOString();

// ---------------------------------------------------------------- 概要

export interface OverviewDto {
  users: { total: number; new7d: number; banned: number };
  diary: { entries: number; openReports: number };
  reviews: { openReports: number };
  developers: { pending: number };
  releases: { pendingApproval: number };
  apps: { published: number };
  downloads: { total: number; last7d: number };
}

export async function getOverview(): Promise<OverviewDto> {
  const n = (query: (trx: Db) => Promise<{ count: number | string } | undefined>) => asService(async (trx) => Number((await query(trx))?.count ?? 0));
  const all = sql<number>`count(*)`.as("count");
  const [total, new7d, banned, entries, diaryOpen, reviewOpen, devPending, relPending, published, dlTotal, dl7d] = await Promise.all([
    n((trx) => trx.selectFrom("profiles").select(all).executeTakeFirst()),
    n((trx) => trx.selectFrom("profiles").select(all).where("created_at", ">=", iso(7)).executeTakeFirst()),
    n((trx) => trx.selectFrom("profiles").select(all).where("banned_at", "is not", null).executeTakeFirst()),
    n((trx) => trx.selectFrom("diary_entries").select(all).executeTakeFirst()),
    n((trx) => trx.selectFrom("diary_reports").select(all).where("status", "=", "open").executeTakeFirst()),
    n((trx) => trx.selectFrom("review_reports").select(all).where("resolved", "=", false).executeTakeFirst()),
    n((trx) => trx.selectFrom("developers").select(all).where("status", "=", "pending").executeTakeFirst()),
    n((trx) => trx.selectFrom("app_releases").select(all).where("status", "in", ["scanned", "approved"]).executeTakeFirst()),
    n((trx) => trx.selectFrom("apps").select(all).where("status", "=", "published").where("admin_only", "=", false).executeTakeFirst()),
    n((trx) => trx.selectFrom("downloads").select(all).executeTakeFirst()),
    n((trx) => trx.selectFrom("downloads").select(all).where("created_at", ">=", iso(7)).executeTakeFirst()),
  ]);
  return {
    users: { total, new7d, banned },
    diary: { entries, openReports: diaryOpen },
    reviews: { openReports: reviewOpen },
    developers: { pending: devPending },
    releases: { pendingApproval: relPending },
    apps: { published },
    downloads: { total: dlTotal, last7d: dl7d },
  };
}

// ---------------------------------------------------------------- ユーザー

export interface UserRowDto {
  id: string;
  email: string | null;
  displayName: string;
  role: string;
  provider: string;
  createdAt: string;
  lastSignInAt: string | null;
  bannedAt: string | null;
  banReason: string | null;
  diaryCount: number;
  reviewCount: number;
  reportsAgainst: number;
}

export async function listUsers(opts: { q?: string; bannedOnly?: boolean; limit?: number; offset?: number }): Promise<{ items: UserRowDto[]; total: number }> {
  const q = opts.q ? sanitizeQuery(opts.q) : null;
  const rows = await asService(
    async (trx) =>
      (
        await sql<Record<string, unknown>>`select * from public.admin_list_users(p_q => ${q}, p_banned_only => ${Boolean(opts.bannedOnly)}, p_limit => ${opts.limit ?? 30}, p_offset => ${opts.offset ?? 0})`.execute(
          trx,
        )
      ).rows,
  );
  return {
    total: rows.length > 0 ? Number(rows[0].total) : 0,
    items: rows.map((r) => ({
      id: r.id as string,
      email: (r.email as string | null) ?? null,
      displayName: (r.display_name as string) ?? "",
      role: r.role as string,
      provider: (r.provider as string) ?? "email",
      createdAt: r.created_at as string,
      lastSignInAt: (r.last_sign_in_at as string | null) ?? null,
      bannedAt: (r.banned_at as string | null) ?? null,
      banReason: (r.ban_reason as string | null) ?? null,
      diaryCount: Number(r.diary_count ?? 0),
      reviewCount: Number(r.review_count ?? 0),
      reportsAgainst: Number(r.reports_against ?? 0),
    })),
  };
}

export async function getUserDetail(id: string) {
  const [profile, authData] = await Promise.all([
    asService((trx) => trx.selectFrom("profiles").select(["id", "display_name", "role", "banned_at", "ban_reason", "created_at"]).where("id", "=", id).executeTakeFirst()),
    serviceClient().auth.admin.getUserById(id).then((r) => r.data),
  ]);
  if (!profile) throw new ModerationError("ユーザーが見つかりません", 404);
  const user = authData?.user;

  const count = (query: (trx: Db) => Promise<{ count: number | string }>) => asService(async (trx) => Number((await query(trx)).count));
  const countAll = { count: sql<number>`count(*)` };
  const [developer, diaryCount, reviewCount, reportsAgainstCount, reportsFiledCount, downloadCount, entries, reviews, reports] = await Promise.all([
    asService((trx) => trx.selectFrom("developers").select(["status", "name", "contact_email", "website", "created_at"]).where("user_id", "=", id).executeTakeFirst()),
    count((trx) => trx.selectFrom("diary_entries").select(countAll.count.as("count")).where("user_id", "=", id).executeTakeFirstOrThrow()),
    count((trx) => trx.selectFrom("reviews").select(countAll.count.as("count")).where("user_id", "=", id).executeTakeFirstOrThrow()),
    count((trx) => trx.selectFrom("diary_reports").select(countAll.count.as("count")).where("reported_user_id", "=", id).executeTakeFirstOrThrow()),
    count((trx) => trx.selectFrom("diary_reports").select(countAll.count.as("count")).where("reporter_id", "=", id).executeTakeFirstOrThrow()),
    count((trx) => trx.selectFrom("downloads").select(countAll.count.as("count")).where("user_id", "=", id).executeTakeFirstOrThrow()),
    asService((trx) =>
      trx.selectFrom("diary_entries").select(["id", "body", "visibility", "photo_path", "created_at"]).where("user_id", "=", id).orderBy("created_at", "desc").limit(10).execute(),
    ),
    asService((trx) =>
      trx
        .selectFrom("reviews")
        .select((eb) => [
          "reviews.id",
          "reviews.rating",
          "reviews.body",
          "reviews.status",
          "reviews.created_at",
          jsonObjectFrom(eb.selectFrom("apps").select("apps.name").whereRef("apps.id", "=", "reviews.app_id")).as("app"),
        ])
        .where("reviews.user_id", "=", id)
        .orderBy("reviews.created_at", "desc")
        .limit(10)
        .execute(),
    ),
    asService((trx) =>
      trx
        .selectFrom("diary_reports")
        .select(["id", "reason", "detail", "status", "entry_body", "created_at"])
        .where("reported_user_id", "=", id)
        .orderBy("created_at", "desc")
        .limit(10)
        .execute(),
    ),
  ]);

  return {
    id: profile.id as string,
    email: user?.email ?? null,
    emailConfirmed: Boolean(user?.email_confirmed_at),
    displayName: (profile.display_name as string) ?? "",
    role: profile.role as string,
    provider: (user?.app_metadata?.provider as string | undefined) ?? "email",
    createdAt: profile.created_at as string,
    lastSignInAt: user?.last_sign_in_at ?? null,
    bannedAt: (profile.banned_at as string | null) ?? null,
    banReason: (profile.ban_reason as string | null) ?? null,
    developer: developer
      ? {
          status: developer.status as string,
          name: developer.name as string,
          contactEmail: developer.contact_email as string,
          website: (developer.website as string | null) ?? null,
        }
      : null,
    counts: { diaryEntries: diaryCount, reviews: reviewCount, reportsAgainst: reportsAgainstCount, reportsFiled: reportsFiledCount, downloads: downloadCount },
    recentEntries: entries.map((e) => ({
      id: e.id as string,
      body: e.body as string,
      visibility: e.visibility as string,
      hasPhoto: Boolean(e.photo_path),
      createdAt: e.created_at as string,
    })),
    recentReviews: reviews.map((r) => {
      const app = r.app;
      return {
        id: r.id as string,
        rating: r.rating as number,
        body: r.body as string,
        status: r.status as string,
        appName: (app?.name as string | undefined) ?? "",
        createdAt: r.created_at as string,
      };
    }),
    reportsAgainst: reports.map((r) => ({
      id: r.id as string,
      reason: r.reason as string,
      detail: (r.detail as string | null) ?? null,
      status: r.status as string,
      entryBody: (r.entry_body as string | null) ?? null,
      createdAt: r.created_at as string,
    })),
  };
}

// ---------------------------------------------------------------- 報告

export interface ReportDto {
  kind: "diary" | "review";
  id: string;
  createdAt: string;
  reason: string;
  detail: string | null;
  /** diary: open/reviewed/actioned/dismissed。review: open/resolved */
  status: string;
  reporter: { id: string; name: string };
  target: { userId: string | null; name: string };
  /** 報告された投稿・レビューの本文(日記は報告時点の控え) */
  body: string;
  /** 日記: 投稿ID(既に削除されていれば null)。レビュー: レビューID */
  contentId: string | null;
  contentLabel: string;
}

export async function listReports(opts: { openOnly: boolean; limit?: number }): Promise<ReportDto[]> {
  const limit = opts.limit ?? 50;

  return asService(async (trx) => {
    let diaryQuery = trx
      .selectFrom("diary_reports")
      .select(["id", "reason", "detail", "status", "entry_id", "entry_body", "reporter_id", "reported_user_id", "created_at"])
      .orderBy("created_at", "desc")
      .limit(limit);
    if (opts.openOnly) diaryQuery = diaryQuery.where("status", "=", "open");

    let reviewQuery = trx
      .selectFrom("review_reports")
      .select((eb) => [
        "review_reports.id",
        "review_reports.reason",
        "review_reports.resolved",
        "review_reports.reporter_id",
        "review_reports.created_at",
        jsonObjectFrom(
          eb
            .selectFrom("reviews")
            .select((eb2) => [
              "reviews.id",
              "reviews.body",
              "reviews.rating",
              "reviews.user_id",
              jsonObjectFrom(eb2.selectFrom("apps").select("apps.name").whereRef("apps.id", "=", "reviews.app_id")).as("app"),
            ])
            .whereRef("reviews.id", "=", "review_reports.review_id"),
        ).as("review"),
      ])
      .orderBy("review_reports.created_at", "desc")
      .limit(limit);
    if (opts.openOnly) reviewQuery = reviewQuery.where("review_reports.resolved", "=", false);

    const diary = await diaryQuery.execute();
    const review = await reviewQuery.execute();

    // 報告された日記の投稿がまだ残っているか(削除済みなら「削除する」操作は不要)
    const entryIds = diary.map((r) => r.entry_id).filter((v): v is string => Boolean(v));
    const liveEntries = entryIds.length ? await trx.selectFrom("diary_entries").select("id").where("id", "in", entryIds).execute() : [];
    const live = new Set(liveEntries.map((e) => e.id));

    const reviews = review.map((r) => ({ r, rv: r.review, app: r.review?.app ?? null }));
    const names = await displayNames(trx, [
      ...diary.flatMap((r) => [r.reporter_id, r.reported_user_id]),
      ...reviews.flatMap(({ r, rv }) => [r.reporter_id, rv?.user_id]),
    ]);

    const items: ReportDto[] = [
      ...diary.map((r) => ({
        kind: "diary" as const,
        id: r.id as string,
        createdAt: r.created_at as string,
        reason: r.reason as string,
        detail: (r.detail as string | null) ?? null,
        status: r.status as string,
        reporter: { id: r.reporter_id as string, name: names.get(r.reporter_id as string) ?? "(不明)" },
        target: {
          userId: (r.reported_user_id as string | null) ?? null,
          name: (r.reported_user_id && names.get(r.reported_user_id as string)) || "(削除済み)",
        },
        body: (r.entry_body as string | null) ?? "",
        contentId: r.entry_id && live.has(r.entry_id) ? r.entry_id : null,
        contentLabel: "ひとこと日記の投稿",
      })),
      ...reviews.map(({ r, rv, app }) => ({
        kind: "review" as const,
        id: String(r.id),
        createdAt: r.created_at as string,
        reason: r.reason as string,
        detail: null,
        status: r.resolved ? "resolved" : "open",
        reporter: { id: r.reporter_id as string, name: names.get(r.reporter_id as string) ?? "(不明)" },
        target: { userId: (rv?.user_id as string | undefined) ?? null, name: (rv?.user_id && names.get(rv.user_id as string)) || "(不明)" },
        body: (rv?.body as string | undefined) ?? "",
        contentId: (rv?.id as string | undefined) ?? null,
        contentLabel: `アプリのレビュー(${(app?.name as string | undefined) ?? "不明なアプリ"}・★${rv?.rating ?? "-"})`,
      })),
    ];
    return items.sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, limit);
  });
}

// ---------------------------------------------------------------- ひとこと日記の投稿

/** 写真の署名付き URL。R2 にあるものは R2 の URL、まだ R2 に無いもの(移行前)は Supabase Storage の URL(戻り道。フェーズ6で消す) */
async function signedPhotoUrls(paths: string[]): Promise<Map<string, string>> {
  if (paths.length === 0) return new Map();
  const urls = new Map<string, string>();
  const legacy: string[] = [];
  for (const path of paths) {
    const key = mediaKey("diary-media", path);
    if (await headObject(key)) urls.set(path, await presignDownload(key, PHOTO_URL_TTL_SECONDS));
    else legacy.push(path);
  }
  if (legacy.length > 0) {
    const { data } = await serviceClient().storage.from("diary-media").createSignedUrls(legacy, PHOTO_URL_TTL_SECONDS);
    for (const d of data ?? []) if (d.path && d.signedUrl) urls.set(d.path, d.signedUrl);
  }
  return urls;
}

export interface DiaryEntryDto {
  id: string;
  userId: string;
  userName: string;
  body: string;
  visibility: string;
  createdAt: string;
  /** 管理者が写真を確認するための、短時間だけ有効なURL */
  photoUrl: string | null;
}

export async function listDiaryEntries(opts: { q?: string; userId?: string; limit?: number; offset?: number }): Promise<DiaryEntryDto[]> {
  const { limit, offset } = clampPage(opts);
  const q = opts.q ? sanitizeQuery(opts.q) : "";
  const { rows, names } = await asService(async (trx) => {
    let query = trx
      .selectFrom("diary_entries")
      .select(["id", "user_id", "body", "visibility", "photo_path", "created_at"])
      .orderBy("created_at", "desc")
      .offset(offset)
      .limit(limit);
    if (opts.userId) query = query.where("user_id", "=", opts.userId);
    if (q) query = query.where("body", "ilike", `%${q}%`);
    const rows = await query.execute();
    return { rows, names: await displayNames(trx, rows.map((r) => r.user_id)) };
  });
  const urls = await signedPhotoUrls(rows.map((r) => r.photo_path).filter((p): p is string => Boolean(p)));
  return rows.map((r) => ({
    id: r.id as string,
    userId: r.user_id as string,
    userName: names.get(r.user_id as string) ?? "(不明)",
    body: r.body as string,
    visibility: r.visibility as string,
    createdAt: r.created_at as string,
    photoUrl: r.photo_path ? (urls.get(r.photo_path as string) ?? null) : null,
  }));
}

// ---------------------------------------------------------------- 開発者・アプリ・監査ログ

export interface DeveloperDto {
  userId: string;
  name: string;
  contactEmail: string;
  website: string | null;
  status: string;
  createdAt: string;
}

export async function listDevelopers(status?: string): Promise<DeveloperDto[]> {
  const data = await asService((trx) => {
    let query = trx.selectFrom("developers").select(["user_id", "name", "contact_email", "website", "status", "created_at"]).orderBy("created_at", "desc");
    if (status) query = query.where("status", "=", status as "pending" | "approved" | "suspended");
    return query.execute();
  });
  return data.map((d) => ({
    userId: d.user_id as string,
    name: d.name as string,
    contactEmail: d.contact_email as string,
    website: (d.website as string | null) ?? null,
    status: d.status as string,
    createdAt: d.created_at as string,
  }));
}

export interface AppRowDto {
  id: string;
  slug: string;
  name: string;
  packageName: string;
  status: string;
  adminOnly: boolean;
  downloadCount: number;
  ratingAvg: number;
  ratingCount: number;
  latestVersion: string | null;
}

export async function listAllApps(): Promise<AppRowDto[]> {
  const { apps, releases } = await asService(async (trx) => {
    const apps = await trx
      .selectFrom("apps")
      .select(["id", "slug", "name", "package_name", "status", "admin_only", "download_count", "rating_avg", "rating_count"])
      .orderBy("created_at", "desc")
      .execute();
    const releases = apps.length
      ? await trx
          .selectFrom("app_releases")
          .select(["app_id", "version_name", "version_code"])
          .where("status", "=", "published")
          .where("app_id", "in", apps.map((a) => a.id))
          .execute()
      : [];
    return { apps, releases };
  });
  const latest = new Map<string, { name: string | null; code: number }>();
  for (const r of releases) {
    const cur = latest.get(r.app_id as string);
    if (!cur || (r.version_code as number) > cur.code) latest.set(r.app_id as string, { name: r.version_name as string | null, code: r.version_code as number });
  }
  return apps.map((a) => ({
    id: a.id as string,
    slug: a.slug as string,
    name: a.name as string,
    packageName: a.package_name as string,
    status: a.status as string,
    adminOnly: Boolean(a.admin_only),
    downloadCount: Number(a.download_count ?? 0),
    ratingAvg: Number(a.rating_avg ?? 0),
    ratingCount: Number(a.rating_count ?? 0),
    latestVersion: latest.get(a.id as string)?.name ?? null,
  }));
}

export interface AuditRowDto {
  id: number;
  action: string;
  targetType: string;
  targetId: string | null;
  adminName: string;
  detail: Record<string, unknown>;
  createdAt: string;
}

export async function listAudit(limit = 50): Promise<AuditRowDto[]> {
  const { rows, names } = await asService(async (trx) => {
    const rows = await trx
      .selectFrom("admin_audit_log")
      .select(["id", "admin_id", "action", "target_type", "target_id", "detail", "created_at"])
      .orderBy("created_at", "desc")
      .limit(clampPage({ limit }, { max: 200 }).limit)
      .execute();
    return { rows, names: await displayNames(trx, rows.map((r) => r.admin_id)) };
  });
  return rows.map((r) => ({
    id: Number(r.id),
    action: r.action as string,
    targetType: r.target_type as string,
    targetId: (r.target_id as string | null) ?? null,
    adminName: (r.admin_id && names.get(r.admin_id as string)) || "(削除済み)",
    detail: (r.detail as Record<string, unknown>) ?? {},
    createdAt: r.created_at as string,
  }));
}

// ---------------------------------------------------------------- 承認待ちリリース

export interface PendingReleaseDto {
  id: string;
  versionName: string | null;
  status: string;
  policyVerdict: string | null;
  policyFindings: Finding[];
  app: { id: string; slug: string; name: string } | null;
}

/** 公開の承認待ち(scanned)・公開停止の承認待ち(approved)のリリース。新しい順 */
export async function listPendingReleases(): Promise<PendingReleaseDto[]> {
  const data = await asService((trx) =>
    trx
      .selectFrom("app_releases")
      .select((eb) => [
        "app_releases.id",
        "app_releases.version_name",
        "app_releases.status",
        "app_releases.policy_verdict",
        "app_releases.policy_findings",
        jsonObjectFrom(eb.selectFrom("apps").select(["apps.id", "apps.slug", "apps.name"]).whereRef("apps.id", "=", "app_releases.app_id")).as("app"),
      ])
      .where("app_releases.status", "in", ["scanned", "approved"])
      .orderBy("app_releases.created_at", "desc")
      .execute(),
  );
  return data.map((r) => ({
    id: r.id as string,
    versionName: (r.version_name as string | null) ?? null,
    status: r.status as string,
    policyVerdict: (r.policy_verdict as string | null) ?? null,
    policyFindings: (r.policy_findings as unknown as Finding[] | null) ?? [],
    app: r.app ?? null,
  }));
}

// ---------------------------------------------------------------- 管理者専用アプリ

export interface PrivateAppDto {
  appId: string;
  slug: string;
  name: string;
  packageName: string;
  releaseId: string;
  versionName: string | null;
  versionCode: number;
  apkSize: number | null;
}

/** 管理者専用アプリ(admin_only)と、その最新の公開リリース */
export async function listPrivateApps(): Promise<PrivateAppDto[]> {
  const { apps, releases } = await asService(async (trx) => {
    const apps = await trx.selectFrom("apps").select(["id", "slug", "name", "package_name"]).where("admin_only", "=", true).where("status", "=", "published").execute();
    if (!apps.length) return { apps, releases: [] };
    const releases = await trx
      .selectFrom("app_releases")
      .select(["id", "app_id", "version_name", "version_code", "apk_size"])
      .where("status", "=", "published")
      .where("app_id", "in", apps.map((a) => a.id))
      .orderBy("version_code", "desc")
      .execute();
    return { apps, releases };
  });
  if (!apps.length) return [];

  const result: PrivateAppDto[] = [];
  for (const app of apps) {
    const release = releases.find((r) => r.app_id === app.id);
    if (!release) continue;
    result.push({
      appId: app.id as string,
      slug: app.slug as string,
      name: app.name as string,
      packageName: app.package_name as string,
      releaseId: release.id as string,
      versionName: (release.version_name as string | null) ?? null,
      versionCode: release.version_code as number,
      apkSize: (release.apk_size as number | null) ?? null,
    });
  }
  return result;
}
