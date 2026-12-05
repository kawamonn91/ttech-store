// CLIスクリプトから Supabase の Storage を service_role で使う(表の読み書きは scripts/lib/db.mjs で DB に直接つなぐ)。
// supabase-js を増やさず、必要な操作だけを fetch で呼ぶ。Storage はフェーズ2 で置き換える。

import { LEGACY_SUPABASE_HOST, need } from "./cli-env.mjs";

export class SupabaseAdmin {
  /** NEXT_PUBLIC_SUPABASE_URL・SUPABASE_SERVICE_ROLE_KEY から作る */
  static fromEnv(env = process.env) {
    const url = need(env, "NEXT_PUBLIC_SUPABASE_URL");
    const key = need(env, "SUPABASE_SERVICE_ROLE_KEY");
    try {
      const parsed = new URL(url);
      console.log(`📡 Supabase: ${parsed.origin}`);
      if (parsed.hostname.includes(LEGACY_SUPABASE_HOST) && !env.ALLOW_LEGACY_SUPABASE) {
        throw new Error(
          `[誤登録防止ガード] 旧クラウド Supabase (${parsed.hostname}) に接続しようとしています。\n` +
          `本番は https://store.kawamonn.com です（TTECH_ENV_FILE=.env.prod.local を確認してください）。\n` +
          `意図して旧環境に接続する場合は ALLOW_LEGACY_SUPABASE=1 を指定してください。`
        );
      }
    } catch (e) {
      if (e.message && e.message.includes("[誤登録防止ガード]")) throw e;
    }
    return new SupabaseAdmin(url, key);
  }

  constructor(url, serviceRoleKey) {
    this.url = url;
    this.auth = { apikey: serviceRoleKey, Authorization: `Bearer ${serviceRoleKey}` };
  }

  async request(path, init = {}) {
    const res = await fetch(`${this.url}${path}`, { ...init, headers: { ...this.auth, ...(init.headers ?? {}) } });
    const text = await res.text();
    if (!res.ok) throw new Error(`Supabase ${init.method ?? "GET"} ${path} -> ${res.status}: ${text}`);
    return text ? JSON.parse(text) : null;
  }

  /** Storage にファイルを置く(同じパスがあれば上書き) */
  upload(bucket, objectPath, body, contentType) {
    return this.request(`/storage/v1/object/${bucket}/${objectPath}`, {
      method: "POST",
      headers: { "Content-Type": contentType, "x-upsert": "true" },
      body,
    });
  }

  /** Storage のファイルを消す(無いファイルは無視される) */
  remove(bucket, objectPaths) {
    return this.request(`/storage/v1/object/${bucket}`, {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prefixes: objectPaths }),
    });
  }
}
