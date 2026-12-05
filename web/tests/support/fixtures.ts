import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import pg from "pg";
import { authDriver, authDriverName, type Credentials } from "./auth-driver";
import { readLocalEnv, assertLocal, webRoot } from "./env";

export const PASSWORD = "Test-password-1!";
export const FIXTURES_FILE = path.join(webRoot, "tests", ".fixtures.json");
export const FAKE_R2 = "http://127.0.0.1:59000";
/** API テストの Web(global-setup.ts が起動する) */
export const TEST_SITE = "http://127.0.0.1:3100";

export type PersonaKey =
  | "user1" | "user2" | "user3" | "user4" | "user5"
  | "dev1" | "dev2" | "admin" | "adminTotp" | "banned" | "deletable";

export interface Persona extends Credentials { id: string }

export interface FixtureApp { id: string; slug: string; packageName: string; publishedReleaseId?: string; pendingReleaseId?: string }

export interface Fixtures {
  personas: Record<PersonaKey, Persona>;
  /** BAN する前にログインして取っておいたもの(BAN されるとログインできないため) */
  bannedSession: { bearer: string; cookie: string };
  categoryId: number;
  apps: { published: FixtureApp; draft: FixtureApp; suspended: FixtureApp; adminOnly: FixtureApp; dev2: FixtureApp };
  diary: { user1PublicEntryId: string; user1User2FriendshipId: string };
  reports: { diaryReportId: string };
  reviewId: string;
}

const PERSONAS: { key: PersonaKey; name: string }[] = [
  { key: "user1", name: "ユーザー1" }, { key: "user2", name: "ユーザー2" }, { key: "user3", name: "ユーザー3" },
  { key: "user4", name: "ユーザー4" }, { key: "user5", name: "ユーザー5" },
  { key: "dev1", name: "開発者1" }, { key: "dev2", name: "開発者2" },
  { key: "admin", name: "管理者" }, { key: "adminTotp", name: "管理者(TOTP)" },
  { key: "banned", name: "BAN済み" }, { key: "deletable", name: "削除用" },
];

/** DB をまっさらにする(全マイグレーションと seed.sql を入れ直す。DB のコンテナを作り直すので1分ほどかかる) */
export function resetDatabase(): void {
  execFileSync("npx", ["supabase", "db", "reset", "--workdir", ".."], { cwd: webRoot, stdio: "pipe", shell: true });
}

/**
 * テストの途中でデータだけを空に戻す(数秒)。スキーマとカテゴリ(seed.sql)はそのまま残し、
 * 利用者(ba_user と、移行前の auth.users。profiles などは外部キーで一緒に消える)とアプリ・日記などの行を消す。
 * keepUserIds の利用者は残す(TOTP つきの管理者。作り直すたびに TOTP を登録すると、コードの時間枠の待ちで遅くなるため)。
 * スキーマの変更は扱わないので、テストの最初の1回は resetDatabase() を使う。
 */
export async function clearData(databaseUrl: string, keepUserIds: string[] = []): Promise<void> {
  const db = new pg.Client({ connectionString: databaseUrl });
  await db.connect();
  try {
    await db.query(`
      truncate public.admin_audit_log, public.downloads, public.review_reports, public.reviews,
               public.diary_reports, public.diary_entries, public.diary_friendships, public.diary_blocks,
               public.app_releases, public.apps, public.developers restart identity cascade;
    `);
    await db.query(`delete from public.ba_user where not (id = any($1::uuid[]))`, [keepUserIds]);
    await db.query(`delete from auth.users where not (id = any($1::uuid[]))`, [keepUserIds]);
    await db.query(`delete from public.ba_session where not ("userId" = any($1::uuid[]))`, [keepUserIds]);
  } finally {
    await db.end();
  }
}

const hex = (s: string) => createHash("sha256").update(s).digest("hex");

/** APK の代わりのバイト列を偽の R2 に置く(ダウンロードのテスト用) */
async function putFakeApk(bucket: string, key: string): Promise<number> {
  const body = Buffer.from(`fake apk ${key}`);
  const res = await fetch(`${FAKE_R2}/${bucket}/${key}`, { method: "PUT", body });
  if (!res.ok) throw new Error(`偽の R2 に置けません: ${res.status}`);
  return body.length;
}

/** Web が使うロール ttech_web を作る(DB を作り直した直後に。何度実行してもよい) */
async function createWebRole(databaseUrl: string): Promise<void> {
  const db = new pg.Client({ connectionString: databaseUrl });
  await db.connect();
  try {
    await db.query(readFileSync(path.join(webRoot, "tests/support/db-roles.sql"), "utf8"));
  } finally {
    await db.end();
  }
}

async function userExists(databaseUrl: string, id: string): Promise<boolean> {
  const db = new pg.Client({ connectionString: databaseUrl });
  await db.connect();
  try {
    return (await db.query(`select 1 from public.ba_user where id = $1`, [id])).rowCount === 1;
  } finally {
    await db.end();
  }
}

/**
 * テストの最初の1回: マイグレーションから DB を作り直し、Web のロールを作る。
 * Web(Next.js)を起動する前に呼ぶ(起動中に DB のコンテナを作り直すと、Web の DB の接続が切れるため)
 */
export async function prepareDatabase(): Promise<void> {
  const env = readLocalEnv();
  assertLocal(env);
  resetDatabase();
  await createWebRole(env.DATABASE_ADMIN_URL);
}

/**
 * 人物とデータを作る。Better Auth のときは Web の API でユーザーを作るので、Web が起動しているときに呼ぶ。
 * full: TOTP つきの管理者も作り直す(prepareDatabase の直後)。それ以外は、前のデータがあれば残して使い回す
 */
export async function setupFixtures(options: { full?: boolean } = {}): Promise<Fixtures> {
  const env = readLocalEnv();
  assertLocal(env);
  // TOTP つきの管理者は、前のデータがあれば残して使い回す
  let keep: Persona | null = null;
  if (!options.full && existsSync(FIXTURES_FILE)) {
    keep = (JSON.parse(readFileSync(FIXTURES_FILE, "utf8")) as Fixtures).personas.adminTotp ?? null;
    // アカウント削除のテストで消えていたら、作り直す
    if (keep && !(await userExists(env.DATABASE_ADMIN_URL, keep.id))) keep = null;
  }
  await clearData(env.DATABASE_ADMIN_URL, keep ? [keep.id] : []);

  const driver = authDriver({ url: env.NEXT_PUBLIC_SUPABASE_URL, anonKey: env.NEXT_PUBLIC_SUPABASE_ANON_KEY, serviceRoleKey: env.SUPABASE_SERVICE_ROLE_KEY, siteUrl: TEST_SITE });
  const personas = {} as Record<PersonaKey, Persona>;
  for (const p of PERSONAS) {
    if (p.key === "adminTotp" && keep) { personas.adminTotp = keep; continue; }
    const c = { email: `${p.key.toLowerCase()}@example.test`, password: PASSWORD };
    personas[p.key] = { ...c, id: await driver.createUser({ ...c, displayName: p.name }) };
  }

  const db = new pg.Client({ connectionString: env.DATABASE_ADMIN_URL });
  await db.connect();
  try {
    const q = (sql: string, params: unknown[] = []) => db.query(sql, params);
    const P = personas;

    // 役割
    await q(`update public.profiles set role = 'admin' where id = any($1)`, [[P.admin.id, P.adminTotp.id]]);
    // 作り直さずに使い回す TOTP の管理者は、表示名の変更(PATCH account/profile)を受けても元に戻す
    await q(`update public.profiles set display_name = $2 where id = $1`, [P.adminTotp.id, "管理者(TOTP)"]);
    // 管理者のアプリ(管理者専用)は、Web の ensureAdminDeveloper と同じく管理者自身の開発者の行が要る
    for (const dev of [P.dev1, P.dev2, P.admin]) {
      await q(
        `insert into public.developers (user_id, name, contact_email, status, verified_at, terms_accepted_at)
         values ($1, $2, $3, 'approved', now(), now())`,
        [dev.id, dev === P.dev1 ? "開発者1" : dev === P.dev2 ? "開発者2" : "T-tech", dev.email],
      );
    }
    if (!P.adminTotp.totpSecret) P.adminTotp.totpSecret = await driver.enrollTotp(P.adminTotp);

    // アプリ
    const categoryId = (await q(`select id from public.categories order by sort_order limit 1`)).rows[0].id as number;
    const bucket = env.R2_BUCKET;
    async function app(owner: Persona, slug: string, status: string, opts: { adminOnly?: boolean; published?: boolean; pending?: boolean } = {}): Promise<FixtureApp> {
      const packageName = `test.fixture.${slug.replace(/-/g, "_")}`;
      const id = (await q(
        `insert into public.apps (slug, package_name, developer_id, name, short_desc, description, category_id, status, admin_only)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9) returning id`,
        [slug, packageName, owner.id, `アプリ ${slug}`, `${slug} の説明`, `${slug} の詳しい説明`, categoryId, status, !!opts.adminOnly],
      )).rows[0].id as string;
      const out: FixtureApp = { id, slug, packageName };
      if (opts.published) {
        const relId = randomUUID();
        const key = `apk/${id}/${relId}.apk`;
        const size = await putFakeApk(bucket, key);
        await q(
          `insert into public.app_releases (id, app_id, version_name, version_code, apk_key, apk_size, sha256, signing_cert_sha256, min_sdk, target_sdk, permissions, release_notes, status)
           values ($1, $2, '1.0.0', 1, $3, $4, $5, $6, 26, 35, '{}', '最初の版', 'published')`,
          [relId, id, key, size, hex(key), hex(`cert-${slug}`)],
        );
        out.publishedReleaseId = relId;
      }
      if (opts.pending) {
        const relId = randomUUID();
        const key = `apk/${id}/${relId}.apk`;
        const size = await putFakeApk(bucket, key);
        await q(
          `insert into public.app_releases (id, app_id, version_name, version_code, apk_key, apk_size, sha256, signing_cert_sha256, min_sdk, target_sdk, permissions, release_notes, status, policy_verdict)
           values ($1, $2, '1.1.0', 2, $3, $4, $5, $6, 26, 35, '{}', '次の版', 'scanned', 'needs_review')`,
          [relId, id, key, size, hex(key), hex(`cert-${slug}`)],
        );
        out.pendingReleaseId = relId;
      }
      return out;
    }
    const apps = {
      published: await app(P.dev1, "fx-published", "published", { published: true, pending: true }),
      draft: await app(P.dev1, "fx-draft", "draft"),
      suspended: await app(P.dev1, "fx-suspended", "suspended"),
      adminOnly: await app(P.admin, "fx-admin-only", "published", { adminOnly: true, published: true }),
      dev2: await app(P.dev2, "fx-dev2", "published", { published: true }),
    };

    // 日記: user1 と user2 は友達、user1 は user5 をブロック
    const friendshipId = (await q(
      `insert into public.diary_friendships (requester_id, addressee_id, status, responded_at) values ($1, $2, 'accepted', now()) returning id`,
      [P.user1.id, P.user2.id],
    )).rows[0].id as string;
    await q(`insert into public.diary_blocks (blocker_id, blocked_id) values ($1, $2)`, [P.user1.id, P.user5.id]);
    const entryId = (await q(
      `insert into public.diary_entries (user_id, body, visibility) values ($1, 'fixture の公開投稿', 'public') returning id`,
      [P.user1.id],
    )).rows[0].id as string;
    const reportId = (await q(
      `insert into public.diary_reports (reporter_id, entry_id, reported_user_id, reason, entry_body) values ($1, $2, $3, 'spam', 'fixture の公開投稿') returning id`,
      [P.user2.id, entryId, P.user1.id],
    )).rows[0].id as string;

    // レビュー: user2 が fx-published に付けたもの
    const reviewId = (await q(
      `insert into public.reviews (app_id, user_id, rating, body, version_code) values ($1, $2, 4, 'fixture のレビュー', 1) returning id`,
      [apps.published.id, P.user2.id],
    )).rows[0].id as string;

    // BAN: ログインしてから(今持っているトークンでの動きを確かめるため)、Web と同じ2つを行う
    const bannedSession = { bearer: await driver.bearer(P.banned), cookie: await driver.cookie(P.banned) };
    await q(`update public.profiles set banned_at = now(), ban_reason = 'fixture' where id = $1`, [P.banned.id]);
    if (authDriverName() === "better-auth") {
      // Web の BAN と同じく、そのユーザーのセッションを全部消す
      await q(`delete from public.ba_session where "userId" = $1`, [P.banned.id]);
    } else {
    const ban = await fetch(`${env.NEXT_PUBLIC_SUPABASE_URL}/auth/v1/admin/users/${P.banned.id}`, {
      method: "PUT",
      headers: { apikey: env.SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({ ban_duration: "876000h" }),
    });
    if (!ban.ok) throw new Error(`BAN に失敗: ${ban.status}`);
    }

    const fixtures: Fixtures = {
      personas, bannedSession, categoryId, apps,
      diary: { user1PublicEntryId: entryId, user1User2FriendshipId: friendshipId },
      reports: { diaryReportId: reportId },
      reviewId,
    };
    writeFileSync(FIXTURES_FILE, JSON.stringify(fixtures, null, 2));
    return fixtures;
  } finally {
    await db.end();
  }
}
