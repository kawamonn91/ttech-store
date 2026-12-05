import { Kysely, PostgresDialect } from "kysely";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readLocalEnv } from "../support/env";
import { resetFixtures } from "../support/http";
import type { Fixtures } from "../support/fixtures";

// Web の DB の入口(src/lib/db)を、ローカルの DB で確かめる。
// 入口は DATABASE_URL(ロール ttech_web)でつなぐので、import の前に設定する。
const env = readLocalEnv();
process.env.DATABASE_URL = env.DATABASE_URL;

type DbModule = typeof import("../../src/lib/db");
let db: DbModule;
let fx: Fixtures;

beforeAll(async () => {
  fx = await resetFixtures();
  db = await import("../../src/lib/db");
});

// 入口が作った接続のプールを閉じる(残っていると Vitest が終わらない)
afterAll(async () => {
  await (globalThis as unknown as { ttechDb?: Kysely<unknown> }).ttechDb?.destroy();
});

/** PostgREST から(service role の鍵で)全行を読む */
async function viaPostgrest(table: string, order: string): Promise<unknown[]> {
  const res = await fetch(`${env.NEXT_PUBLIC_SUPABASE_URL}/rest/v1/${table}?select=*&order=${order}`, {
    headers: { apikey: env.SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}` },
  });
  expect(res.status).toBe(200);
  return res.json();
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

describe("DB の入口(asAnon・asUser・asService)", () => {
  describe.each(TABLES)("%s の行の形が PostgREST と同じ", (table, keys) => {
    it("全行が一致する", async () => {
      const expected = await viaPostgrest(table, keys.join(","));
      const actual = await db.asService((trx) => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any -- 表の名前を変数で渡すため
        let q = (trx as any).selectFrom(table).selectAll();
        for (const k of keys) q = q.orderBy(k);
        return q.execute();
      });
      expect(actual).toEqual(expected);
    });
  });

  it("権限が効く: 下書きのアプリは未ログインでは読めず、持ち主と service では読める", async () => {
    const read = (trx: import("../../src/lib/db").Db) => trx.selectFrom("apps").select("slug").where("slug", "=", "fx-draft").execute();
    expect(await db.asAnon(read)).toEqual([]);
    expect(await db.asUser({ id: fx.personas.dev1.id, aal: "aal1" }, read)).toEqual([{ slug: "fx-draft" }]);
    expect(await db.asService(read)).toEqual([{ slug: "fx-draft" }]);
  });

  it("設定がトランザクションの外に漏れない(接続が1本のプールで、ユーザーの直後に未ログイン)", async () => {
    const holder = globalThis as unknown as { ttechDb?: Kysely<unknown> };
    const previous = holder.ttechDb;
    holder.ttechDb = new Kysely({
      dialect: new PostgresDialect({ pool: new pg.Pool({ connectionString: env.DATABASE_URL, max: 1, options: "-c TimeZone=UTC" }) }),
    });
    try {
      await db.asUser({ id: fx.personas.user1.id, aal: "aal1" }, async (trx) => {
        const r = await db.sql<{ u: string }>`select current_user as u`.execute(trx);
        expect(r.rows[0].u).toBe("authenticated");
      });
      const after = await db.asAnon(async (trx) => {
        const r = await db.sql<{ claims: string; u: string }>`select current_setting('request.jwt.claims', true) as claims, current_user as u`.execute(trx);
        return r.rows[0];
      });
      expect(JSON.parse(after.claims)).toEqual({ role: "anon" });
      expect(after.u).toBe("anon");
    } finally {
      await holder.ttechDb?.destroy();
      holder.ttechDb = previous;
    }
  });

  it("ロールを切り替えなければ何も読めない", async () => {
    const client = new pg.Client({ connectionString: env.DATABASE_URL });
    await client.connect();
    try {
      await expect(client.query("select * from public.apps")).rejects.toMatchObject({ code: "42501" });
    } finally {
      await client.end();
    }
  });
});
