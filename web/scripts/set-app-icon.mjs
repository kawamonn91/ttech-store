#!/usr/bin/env node
// アプリのストア掲載アイコンを設定する。SVG(ランチャーアイコンと同じ意匠でよい)から
// PNGを生成して R2(media/app-media/<パス>)にアップロードし、apps.icon_path を更新する。
//
// 使い方: node scripts/set-app-icon.mjs --slug <slug> --svg <path-to-svg> [--size 512]

import { readFileSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { loadEnvLocal, need, parseArgs } from "./lib/cli-env.mjs";
import { closeDb, withService } from "./lib/db.mjs";
import { appBySlug, updateRow } from "./lib/store-db.mjs";
import { mediaKey, R2 } from "./lib/r2.mjs";

async function main() {
  loadEnvLocal();
  const args = parseArgs(process.argv.slice(2));
  const slug = need(args, "slug");
  const svgPath = need(args, "svg");
  const size = Number(args.size ?? 512);

  const r2 = new R2(process.env);
  const app = await withService((c) => appBySlug(c, slug, ["id", "name", "icon_path"]));

  const png = await sharp(readFileSync(path.resolve(svgPath))).resize(size, size).png().toBuffer();
  const objectPath = `${app.id}/icon-${Date.now()}.png`;
  await r2.put(mediaKey("app-media", objectPath), png, "image/png");
  await withService((c) => updateRow(c, "apps", { id: app.id }, { icon_path: objectPath }));
  if (app.icon_path && app.icon_path !== objectPath) {
    await r2.delete(mediaKey("app-media", app.icon_path));
  }

  console.log(`アイコンを設定しました: ${app.name} -> ${objectPath}`);
}

main()
  .catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
  })
  .finally(closeDb);
