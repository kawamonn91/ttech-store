// CLI スクリプトから PostgreSQL に直接つなぐ(PostgREST を通さない)。
// 型の変換は Web(src/lib/db/index.ts)と同じにする。
//
// 本番に対して使うときは、先に DB へのトンネルを開く(Start-DbTunnel)。DATABASE_URL はトンネルの先を向く。

import pg from "pg";
import { LEGACY_SUPABASE_HOST, need } from "./cli-env.mjs";

pg.types.setTypeParser(pg.types.builtins.TIMESTAMPTZ, (v) => v.replace(" ", "T").replace(/([+-]\d{2})$/, "$1:00"));
pg.types.setTypeParser(pg.types.builtins.TIMESTAMP, (v) => v.replace(" ", "T"));
pg.types.setTypeParser(pg.types.builtins.DATE, (v) => v);
pg.types.setTypeParser(pg.types.builtins.INT8, (v) => Number(v));
pg.types.setTypeParser(pg.types.builtins.NUMERIC, (v) => Number(v));

let pool = null;

/** DATABASE_URL を返す。旧クラウド Supabase を指していたら止める(本番へ勝手に切り替えない) */
export function databaseUrl(env = process.env) {
  const url = need(env, "DATABASE_URL");
  const parsed = new URL(url);
  if (parsed.hostname.includes(LEGACY_SUPABASE_HOST.split(".")[0]) && !env.ALLOW_LEGACY_SUPABASE) {
    throw new Error("[誤登録防止ガード] 旧クラウド Supabase の DB に接続しようとしています。TTECH_ENV_FILE を確認してください。");
  }
  return url;
}

function getPool(env = process.env) {
  if (pool) return pool;
  const url = databaseUrl(env);
  const parsed = new URL(url);
  console.log(`🗄  DB: ${parsed.hostname}:${parsed.port || 5432}`);
  pool = new pg.Pool({ connectionString: url, max: 2, options: "-c TimeZone=UTC" });
  return pool;
}

/** service_role の権限で、1つのトランザクションの中で fn(client) を実行する。失敗したら取り消す */
export async function withService(fn, env = process.env) {
  const client = await getPool(env).connect();
  try {
    await client.query("begin");
    await client.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ role: "service_role" })]);
    await client.query("set local role service_role");
    const result = await fn(client);
    await client.query("commit");
    return result;
  } catch (e) {
    await client.query("rollback").catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

/** 接続を閉じる(スクリプトの最後に呼ぶ。開いたままだと Node が終わらない) */
export async function closeDb() {
  await pool?.end();
  pool = null;
}
