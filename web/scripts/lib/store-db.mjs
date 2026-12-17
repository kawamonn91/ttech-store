// CLI スクリプトが使う、ストアの表の読み書き。どれも withService の中の client を受け取る。
// 値は必ず $1 などのパラメータで渡す(文字列をつないで SQL を作らない)。列の名前は下の一覧にあるものだけ使える。

const COLUMNS = {
  apps: ["id", "slug", "package_name", "developer_id", "name", "short_desc", "description", "category_id", "status", "admin_only", "icon_path", "screenshots", "signing_cert_sha256"],
  app_releases: [
    "id", "app_id", "apk_key", "release_notes", "status", "version_name", "version_code", "apk_size", "min_sdk", "target_sdk", "permissions",
    "sha256", "signing_cert_sha256", "scan_result", "policy_verdict", "policy_version", "policy_findings", "auto_approved", "reviewed_by",
  ],
  developers: ["user_id", "name", "contact_email", "status", "verified_at"],
};
// jsonb の列は文字列にして渡す(pg は JS の配列を PostgreSQL の配列の形で送るため)。text[] の列は配列のまま
const JSONB = new Set(["scan_result", "policy_findings"]);

function cols(table, names) {
  for (const n of names) if (!COLUMNS[table].includes(n)) throw new Error(`${table}.${n} は使えない列です`);
  return names.map((n) => `"${n}"`);
}
const value = (column, v) => (JSONB.has(column) && v !== null && typeof v === "object" ? JSON.stringify(v) : v);

async function one(client, text, params) {
  return (await client.query(text, params)).rows[0] ?? null;
}

export async function insertRow(client, table, row) {
  const names = Object.keys(row);
  const list = cols(table, names);
  return one(
    client,
    `insert into public.${table} (${list.join(", ")}) values (${names.map((_, i) => `$${i + 1}`).join(", ")}) returning *`,
    names.map((n) => value(n, row[n])),
  );
}

/** where は1つの列の一致だけ(例: { id: "..." }) */
export async function updateRow(client, table, where, patch) {
  const [[key, keyValue]] = Object.entries(where);
  cols(table, [key]);
  const names = Object.keys(patch);
  const list = cols(table, names);
  const res = await client.query(
    `update public.${table} set ${list.map((c, i) => `${c} = $${i + 1}`).join(", ")} where "${key}" = $${names.length + 1}`,
    [...names.map((n) => value(n, patch[n])), keyValue],
  );
  return res.rowCount;
}

/** URL用の名前(slug)でアプリを1件引く。無ければ例外 */
export async function appBySlug(client, slug, columns = ["id", "name"]) {
  const app = await one(client, `select ${cols("apps", columns).join(", ")} from public.apps where slug = $1`, [slug]);
  if (!app) throw new Error(`アプリが見つかりません: slug=${slug}`);
  return app;
}

export function appByPackage(client, packageName) {
  return one(client, "select id, slug, package_name, status, signing_cert_sha256 from public.apps where package_name = $1", [packageName]);
}

export async function categoryIdBySlug(client, slug) {
  return (await one(client, "select id from public.categories where slug = $1", [slug]))?.id;
}

/** 管理者自身を「承認済み開発者」にする(Web の ensureAdminDeveloper と同じ) */
export async function ensureDeveloper(client, userId) {
  if (await one(client, "select user_id from public.developers where user_id = $1", [userId])) return;
  await insertRow(client, "developers", { user_id: userId, name: "T-tech", contact_email: "", status: "approved", verified_at: new Date().toISOString() });
}

export async function adminOnlyApps(client) {
  return (await client.query("select id, slug, name, package_name, status, admin_only from public.apps where admin_only = true")).rows;
}

export async function releasesOf(client, appId) {
  return (await client.query("select id, status, version_name, version_code from public.app_releases where app_id = $1 order by version_code desc", [appId])).rows;
}
