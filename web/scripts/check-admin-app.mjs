#!/usr/bin/env node
// 診断用(読み取り専用): admin_only なアプリの登録状況・公開中リリースの有無を確認する。
import { loadEnvLocal } from "./lib/cli-env.mjs";
import { closeDb, withService } from "./lib/db.mjs";
import { adminOnlyApps, releasesOf } from "./lib/store-db.mjs";

async function main() {
  loadEnvLocal();
  const apps = await withService((c) => adminOnlyApps(c));
  console.log("admin_only=true のアプリ:", JSON.stringify(apps, null, 2));

  for (const app of apps) {
    const releases = await withService((c) => releasesOf(c, app.id));
    console.log(`  ${app.slug} のリリース:`, JSON.stringify(releases, null, 2));
  }
}

main()
  .catch((e) => {
    console.error(e.message || e);
    process.exitCode = 1;
  })
  .finally(closeDb);
