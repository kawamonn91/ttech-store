import type { SelectQueryBuilder } from "kysely";
import { jsonObjectFrom } from "kysely/helpers/postgres";
import { withDb, clampPage, type Db } from "./db";
import type { DB } from "./db/schema";
import {
  mediaUrl,
  toDetail,
  toLatest,
  toSummary,
  type AppDetailDto,
  type AppRow,
  type AppSummaryDto,
  type CategoryDto,
  type IndexEntryDto,
  type ReleaseRow,
} from "./dto";

/**
 * 公開カタログの読み取り。公開中(published)で管理者専用でないアプリと、承認済みの開発者の名前だけを返す
 * (RLS の apps_select_public・developers_select_public と同じ。docs/supabase-removal/authz-map.md)。
 * Web ページと /api/v1 の両方がここを使う。
 */

/** アプリ一覧・詳細で読む列(カテゴリと開発者の名前を埋め込む) */
function appQuery(trx: Db) {
  return trx.selectFrom("apps").select((eb) => [
    "apps.id",
    "apps.slug",
    "apps.package_name",
    "apps.name",
    "apps.short_desc",
    "apps.description",
    "apps.icon_path",
    "apps.screenshots",
    "apps.download_count",
    "apps.rating_avg",
    "apps.rating_count",
    jsonObjectFrom(eb.selectFrom("categories").select(["categories.slug", "categories.name"]).whereRef("categories.id", "=", "apps.category_id")).as("category"),
    jsonObjectFrom(
      eb.selectFrom("developers").select(["developers.name"]).whereRef("developers.user_id", "=", "apps.developer_id").where("developers.status", "=", "approved"),
    ).as("developer"),
  ]);
}

const RELEASE_COLUMNS = ["id", "app_id", "version_name", "version_code", "apk_size", "min_sdk", "permissions", "release_notes", "published_at"] as const;

export type SortKey = "new" | "popular" | "rating";

async function latestByApp(trx: Db, appIds: string[]): Promise<Map<string, ReleaseRow>> {
  if (appIds.length === 0) return new Map();
  const rows = await trx.selectFrom("latest_releases").select(RELEASE_COLUMNS).where("app_id", "in", appIds).execute();
  return new Map((rows as unknown as ReleaseRow[]).map((r) => [r.app_id, r]));
}

async function summaries(trx: Db, rows: AppRow[]): Promise<AppSummaryDto[]> {
  const latest = await latestByApp(trx, rows.map((r) => r.id));
  return rows.map((r) => toSummary(r, latest.get(r.id)));
}

export async function listCategories(): Promise<CategoryDto[]> {
  return withDb((trx) => trx.selectFrom("categories").select(["slug", "name"]).orderBy("sort_order").execute());
}

/** 検索語から、LIKE のパターンや区切りとして働く文字を除く */
export function sanitizeQuery(q: string): string {
  return q.replace(/[,()%*_\\]/g, " ").trim().slice(0, 80);
}

export interface ListOptions {
  q?: string;
  category?: string;
  sort?: SortKey;
  featured?: boolean;
  limit?: number;
  offset?: number;
}

export async function listApps(opts: ListOptions = {}): Promise<{ items: AppSummaryDto[]; total: number }> {
  const { limit, offset } = clampPage(opts);
  return withDb(async (trx) => {
    let categoryId: number | undefined;
    if (opts.category) {
      const category = await trx.selectFrom("categories").select("id").where("slug", "=", opts.category).executeTakeFirst();
      if (!category) return { items: [], total: 0 };
      categoryId = category.id;
    }
    const q = opts.q ? sanitizeQuery(opts.q) : "";

    const applyFilters = <O>(qb: SelectQueryBuilder<DB, "apps", O>): SelectQueryBuilder<DB, "apps", O> => {
      let next = qb.where("apps.status", "=", "published").where("apps.admin_only", "=", false);
      if (categoryId !== undefined) next = next.where("apps.category_id", "=", categoryId);
      if (opts.featured) next = next.where("apps.featured", "=", true);
      if (q) {
        const pattern = `%${q}%`;
        next = next.where((eb) => eb.or([eb("apps.name", "ilike", pattern), eb("apps.short_desc", "ilike", pattern)]));
      }
      return next;
    };

    let query = applyFilters(appQuery(trx));
    const countQuery = applyFilters(trx.selectFrom("apps").select((eb) => eb.fn.countAll<number>().as("count")));

    switch (opts.sort ?? "new") {
      case "popular":
        query = query.orderBy("apps.download_count", "desc").orderBy("apps.created_at", "desc").orderBy("apps.slug", "asc");
        break;
      case "rating":
        query = query.orderBy("apps.rating_avg", "desc").orderBy("apps.rating_count", "desc").orderBy("apps.created_at", "desc").orderBy("apps.slug", "asc");
        break;
      default:
        query = query.orderBy("apps.created_at", "desc").orderBy("apps.slug", "asc");
    }

    const rows = await query.offset(offset).limit(limit).execute();
    const { count } = await countQuery.executeTakeFirstOrThrow();
    return { items: await summaries(trx, rows as unknown as AppRow[]), total: Number(count) };
  });
}

export async function getHome() {
  const [featured, newest, popular] = await Promise.all([
    listApps({ featured: true, limit: 10 }),
    listApps({ sort: "new", limit: 10 }),
    listApps({ sort: "popular", limit: 10 }),
  ]);
  return { featured: featured.items, newest: newest.items, popular: popular.items, total: newest.total };
}

/** 公開中のアプリ1件を、URL用の名前(slug)かパッケージ名で引く */
async function getPublishedApp(column: "slug" | "package_name", value: string): Promise<AppDetailDto | null> {
  return withDb(async (trx) => {
    const row = (await appQuery(trx).where("apps.status", "=", "published").where("apps.admin_only", "=", false).where(`apps.${column}`, "=", value).executeTakeFirst()) as unknown as AppRow | undefined;
    if (!row) return null;
    const latest = await latestByApp(trx, [row.id]);
    return toDetail(row, latest.get(row.id));
  });
}

export function getAppBySlug(slug: string): Promise<AppDetailDto | null> {
  return getPublishedApp("slug", slug);
}

export function getAppByPackage(packageName: string): Promise<AppDetailDto | null> {
  return getPublishedApp("package_name", packageName);
}

/** 更新チェック用: 公開中で最新リリースを持つ全アプリの軽量一覧 */
export async function getIndex(): Promise<IndexEntryDto[]> {
  return withDb(async (trx) => {
    const rows = await trx
      .selectFrom("apps")
      .select(["id", "slug", "package_name", "name", "icon_path"])
      .where("status", "=", "published")
      .where("admin_only", "=", false)
      .orderBy("slug", "asc")
      .execute();
    const latest = await latestByApp(trx, rows.map((r) => r.id));

    const items: IndexEntryDto[] = [];
    for (const r of rows) {
      const release = toLatest(latest.get(r.id));
      if (!release) continue;
      items.push({ slug: r.slug, packageName: r.package_name, name: r.name, iconUrl: mediaUrl(r.icon_path), latest: release });
    }
    return items;
  });
}
