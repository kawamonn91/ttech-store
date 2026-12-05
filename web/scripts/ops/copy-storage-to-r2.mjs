// Supabase Storage のバケットの画像を、R2 の media/<bucket>/<パス> に複製する(何度実行してもよい)。
// 使い方: node scripts/ops/copy-storage-to-r2.mjs --bucket app-media [--dry-run]
//   TTECH_ENV_FILE で設定ファイルを選ぶ(本番は .env.prod.local)。
//   Storage は NEXT_PUBLIC_SUPABASE_URL と SUPABASE_SERVICE_ROLE_KEY で読む(このスクリプトはフェーズ6で消す)。

import { pathToFileURL } from "node:url";
import { loadEnvLocal, need, parseArgs } from "../lib/cli-env.mjs";
import { mediaKey, R2 } from "../lib/r2.mjs";

const BUCKETS = ["app-media", "diary-media"];

function storage(env) {
  const url = need(env, "NEXT_PUBLIC_SUPABASE_URL").replace(/\/+$/, "");
  const key = need(env, "SUPABASE_SERVICE_ROLE_KEY");
  const headers = { apikey: key, Authorization: `Bearer ${key}` };
  const encode = (p) => p.split("/").map(encodeURIComponent).join("/");
  return {
    /** フォルダの中身(1000件ずつ) */
    async list(bucket, prefix, offset) {
      const res = await fetch(`${url}/storage/v1/object/list/${bucket}`, {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({ prefix, limit: 1000, offset, sortBy: { column: "name", order: "asc" } }),
      });
      if (!res.ok) throw new Error(`Storage の一覧に失敗しました: ${res.status} ${await res.text()}`);
      return res.json();
    },
    async get(bucket, path) {
      const res = await fetch(`${url}/storage/v1/object/${bucket}/${encode(path)}`, { headers });
      if (!res.ok) throw new Error(`Storage から読めませんでした: ${path} ${res.status}`);
      return { body: Buffer.from(await res.arrayBuffer()), contentType: res.headers.get("content-type") ?? "application/octet-stream" };
    },
  };
}

/** バケットの中のファイルのパスを、フォルダをたどってすべて返す(id が null の項目はフォルダ) */
async function listAll(st, bucket, prefix = "") {
  const out = [];
  for (let offset = 0; ; offset += 1000) {
    const items = await st.list(bucket, prefix, offset);
    for (const item of items) {
      const path = prefix ? `${prefix}/${item.name}` : item.name;
      if (item.id === null) out.push(...(await listAll(st, bucket, path)));
      else out.push({ path, size: Number(item.metadata?.size ?? -1) });
    }
    if (items.length < 1000) break;
  }
  return out;
}

/**
 * Storage のバケットを R2 に複製する。R2 に同じ大きさのものが既にあれば飛ばす。PUT のあと HEAD で大きさを確かめる。
 * @returns {{ total: number, copied: number, skipped: number, failed: number }}
 */
export async function copyBucket({ bucket, dryRun = false, log = console.log, env = process.env }) {
  if (!BUCKETS.includes(bucket)) throw new Error(`--bucket は ${BUCKETS.join(" / ")} のどれか`);
  const st = storage(env);
  const r2 = new R2(env, { noTimeout: true });
  const files = await listAll(st, bucket);
  const result = { total: files.length, copied: 0, skipped: 0, failed: 0 };
  for (const { path, size } of files) {
    const key = mediaKey(bucket, path);
    try {
      // 一覧の大きさが分かれば、読み出す前に R2 と比べて飛ばす(分からなければ読んでから比べる)
      const existing = await r2.head(key);
      if (existing && size >= 0 && existing.size === size) {
        result.skipped++;
        continue;
      }
      if (dryRun) {
        log(`複製する予定: ${path}${size >= 0 ? ` (${size} bytes)` : ""}`);
        result.copied++;
        continue;
      }
      const { body, contentType } = await st.get(bucket, path);
      if (existing && existing.size === body.length) {
        result.skipped++;
        continue;
      }
      await r2.put(key, body, contentType);
      const after = await r2.head(key);
      if (!after || after.size !== body.length) throw new Error(`複製後の大きさが違います (${after?.size} ≠ ${body.length})`);
      result.copied++;
    } catch (e) {
      result.failed++;
      log(`失敗: ${path}: ${e.message}`);
    }
  }
  log(`合計 ${result.total} / 複製${dryRun ? "(予定)" : ""} ${result.copied} / 既存で飛ばした ${result.skipped} / 失敗 ${result.failed}`);
  return result;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  loadEnvLocal();
  const args = parseArgs(process.argv.slice(2), { booleanFlags: ["dry-run"] });
  copyBucket({ bucket: need(args, "bucket"), dryRun: args["dry-run"] })
    .then((r) => {
      if (r.failed > 0) process.exitCode = 1;
    })
    .catch((e) => {
      console.error(e.message || e);
      process.exitCode = 1;
    });
}
