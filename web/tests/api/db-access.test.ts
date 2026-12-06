import type { Kysely } from "kysely";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readLocalEnv } from "../support/env";
import { normalize } from "./normalize";
import { resetFixtures } from "../support/http";

// Web の DB の入口(src/lib/db)を、ローカルの DB で確かめる。
// 入口は DATABASE_URL(ロール ttech_web)でつなぐので、import の前に設定する。
const env = readLocalEnv();
process.env.DATABASE_URL = env.DATABASE_URL;

type DbModule = typeof import("../../src/lib/db");
let db: DbModule;

beforeAll(async () => {
  await resetFixtures();
  db = await import("../../src/lib/db");
});

// 入口が作った接続のプールを閉じる(残っていると Vitest が終わらない)
afterAll(async () => {
  await (globalThis as unknown as { ttechDb?: Kysely<unknown> }).ttechDb?.destroy();
});

/** 毎回変わる値(UUID・日時・ランダムな友達コード・APK のハッシュ)をならし、並びを固定する */
function snapshotRows(rows: unknown[]): string[] {
  const RANDOM = new Set(["friend_code", "sha256"]);
  return rows
    .map((r) => normalize(Object.fromEntries(Object.entries(r as Record<string, unknown>).map(([k, v]) => [k, RANDOM.has(k) && v ? "<random>" : v]))))
    .map((r) => JSON.stringify(r))
    .sort();
}

const TABLES: [string, string[]][] = [
  ["profiles", ["id"]],
  ["developers", ["user_id"]],
  ["categories", ["id"]],
  ["apps", ["id"]],
  ["app_releases", ["id"]],
  ["downloads", ["id"]],
  ["reviews", ["id"]],
  ["diary_entries", ["id"]],
  ["diary_friendships", ["id"]],
  ["diary_blocks", ["blocker_id", "blocked_id"]],
  ["diary_reports", ["id"]],
  ["admin_audit_log", ["id"]],
  ["latest_releases", ["id"]],
];

describe("DB の入口(withDb)", () => {
  // 行の形(日時の書き方・数の型など)は、PostgREST の結果と同じだったときに記録したスナップショットと比べる(フェーズ6 で PostgREST を外した)
  describe.each(TABLES)("%s の行の形が PostgREST と同じ", (table, keys) => {
    it("全行が一致する", async () => {
      const actual = await db.withDb((trx) => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any -- 表の名前を変数で渡すため
        let q = (trx as any).selectFrom(table).selectAll();
        for (const k of keys) q = q.orderBy(k);
        return q.execute();
      });
      expect(snapshotRows(actual as unknown[])).toMatchSnapshot();
    });
  });

  it("Web のロール(ttech_web)のまま動き、ロールを切り替えない", async () => {
    const r = await db.withDb((trx) => db.sql<{ u: string; s: string }>`select current_user as u, session_user as s`.execute(trx));
    expect(r.rows[0]).toEqual({ u: "ttech_web", s: "ttech_web" });
  });

  // フェーズ7 から、Web のロールは表に直接の権限を持つ(判定は Web のコード)。表の作成や削除はできない
  it("Web のロールは表を直接読めるが、表の作成はできない", async () => {
    const client = new pg.Client({ connectionString: env.DATABASE_URL });
    await client.connect();
    try {
      await expect(client.query("select count(*) from public.apps")).resolves.toBeTruthy();
      await expect(client.query("create table public.ttech_web_should_not_create (id int)")).rejects.toMatchObject({ code: "42501" });
    } finally {
      await client.end();
    }
  });
});
