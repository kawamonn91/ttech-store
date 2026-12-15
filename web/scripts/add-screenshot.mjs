#!/usr/bin/env node
// ストア掲載用のスクリーンショットを1枚追加する(既存のscreenshotsに追記、最大8枚)。
// PNGはすでに実機/エミュレータで撮ったものをそのまま使う想定なので、ここでは加工しない。
//
// 使い方: node scripts/add-screenshot.mjs --slug <slug> --image <path-to-png> [--reset]
//
// --reset: 今のスクリーンショットをすべて外してから追加する(撮り直しの1枚目に付ける)。

import { readFileSync } from "node:fs";
import path from "node:path";
import { loadEnvLocal, need, parseArgs } from "./lib/cli-env.mjs";
import { closeDb, withService } from "./lib/db.mjs";
import { appBySlug, updateRow } from "./lib/store-db.mjs";
import { mediaKey, R2 } from "./lib/r2.mjs";

const MAX_SCREENSHOTS = 8; // web/src/lib/app-rules.ts の DEVELOPER_LIMITS.maxScreenshots と同じ

async function main() {
  loadEnvLocal();
  const args = parseArgs(process.argv.slice(2), { booleanFlags: ["reset"] });
  const slug = need(args, "slug");
  const imagePath = need(args, "image");

  const r2 = new R2(process.env);
  const app = await withService((c) => appBySlug(c, slug, ["id", "name", "screenshots"]));
  const existing = app.screenshots ?? [];
  if (!args.reset && existing.length >= MAX_SCREENSHOTS) {
    throw new Error(`スクリーンショットは最大 ${MAX_SCREENSHOTS} 枚までです（--reset で差し替え）`);
  }

  const objectPath = `${app.id}/screenshot-${Date.now()}.png`;
  await r2.put(mediaKey("app-media", objectPath), readFileSync(path.resolve(imagePath)), "image/png");

  const shots = [...(args.reset ? [] : existing), objectPath];
  await withService((c) => updateRow(c, "apps", { id: app.id }, { screenshots: shots }));
  if (args.reset && existing.length > 0) {
    for (const old of existing) await r2.delete(mediaKey("app-media", old));
    console.log(`前のスクリーンショットを ${existing.length} 枚消しました`);
  }

  console.log(`スクリーンショットを追加しました: ${app.name} -> ${objectPath} (${shots.length}枚目)`);
}

main()
  .catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
  })
  .finally(closeDb);
