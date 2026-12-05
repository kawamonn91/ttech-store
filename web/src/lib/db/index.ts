import { Kysely, PostgresDialect, sql, type Transaction } from "kysely";
import pg from "pg";
import { env } from "../env";
import type { DB } from "./schema";

export * from "./helpers";

/**
 * 日時は、これまで(PostgREST)と同じ形の文字列で返す。API の応答の形を変えないため。
 * 例: "2026-10-04 15:10:00.123456+00" → "2026-10-04T15:10:00.123456+00:00"
 * 接続のタイムゾーンは UTC に固定している(下の options)。
 */
export function toPostgrestTimestamp(value: string): string {
  return value.replace(" ", "T").replace(/([+-]\d{2})$/, "$1:00");
}
pg.types.setTypeParser(pg.types.builtins.TIMESTAMPTZ, toPostgrestTimestamp);
pg.types.setTypeParser(pg.types.builtins.TIMESTAMP, (v) => v.replace(" ", "T"));
pg.types.setTypeParser(pg.types.builtins.DATE, (v) => v);
pg.types.setTypeParser(pg.types.builtins.INT8, (v) => Number(v));
pg.types.setTypeParser(pg.types.builtins.NUMERIC, (v) => Number(v));

export type Db = Transaction<DB>;

/** RLS の判定に渡す「誰のリクエストか」。aal は2段階認証済みか(管理者の判定 is_admin() が使う) */
export interface DbUser {
  id: string;
  aal: "aal1" | "aal2";
}

// 開発中のホットリロードで接続が増え続けないよう、1つだけ作って使い回す
const globalForDb = globalThis as unknown as { ttechDb?: Kysely<DB> };

function db(): Kysely<DB> {
  globalForDb.ttechDb ??= new Kysely<DB>({
    dialect: new PostgresDialect({
      pool: new pg.Pool({ connectionString: env.databaseUrl(), max: 10, options: "-c TimeZone=UTC" }),
    }),
  });
  return globalForDb.ttechDb;
}

async function begin(trx: Db, role: "anon" | "authenticated" | "service_role", claims: Record<string, unknown>) {
  // PostgREST と同じく、トランザクションの中だけで有効な設定にする(true = local)
  await sql`select set_config('request.jwt.claims', ${JSON.stringify(claims)}, true)`.execute(trx);
  if (role === "anon") await sql`set local role anon`.execute(trx);
  else if (role === "authenticated") await sql`set local role authenticated`.execute(trx);
  else await sql`set local role service_role`.execute(trx);
}

/** 未ログインの人と同じ権限で実行する(RLS が効く。公開データの読み取り用) */
export function asAnon<T>(fn: (trx: Db) => Promise<T>): Promise<T> {
  return db().transaction().execute(async (trx) => {
    await begin(trx, "anon", { role: "anon" });
    return fn(trx);
  });
}

/** ログイン中のユーザーとして実行する(RLS が効く) */
export function asUser<T>(user: DbUser, fn: (trx: Db) => Promise<T>): Promise<T> {
  return db().transaction().execute(async (trx) => {
    await begin(trx, "authenticated", { sub: user.id, role: "authenticated", aal: user.aal });
    return fn(trx);
  });
}

/**
 * サーバーの権限で実行する(RLS を通らない)。これまでの serviceClient() と同じ扱い:
 * 管理者の確認・署名の検証などの認可チェックを通った後にだけ使うこと。
 */
export function asService<T>(fn: (trx: Db) => Promise<T>): Promise<T> {
  return db().transaction().execute(async (trx) => {
    await begin(trx, "service_role", { role: "service_role" });
    return fn(trx);
  });
}

/**
 * jsonb の列の値を JSON の文字列にする。pg のドライバーは JS の配列を PostgreSQL の配列(text[] など)の形にして送るため、
 * jsonb の列に配列やオブジェクトを書くときは、文字列にして渡す(text[] の列は配列のまま渡すこと)。
 */
const JSONB_COLUMNS = new Set(["scan_result", "policy_findings", "detail"]);
export function withJsonb<T extends Record<string, unknown>>(row: T): T {
  const out: Record<string, unknown> = { ...row };
  for (const key of Object.keys(out)) {
    if (JSONB_COLUMNS.has(key) && out[key] !== null && out[key] !== undefined && typeof out[key] !== "string") out[key] = JSON.stringify(out[key]);
  }
  return out as T;
}

export { sql };
