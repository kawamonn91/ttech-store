#!/usr/bin/env node
// ローカルの DB から Kysely の型(src/lib/db/schema.ts)を作る。
// 日時は文字列、int8・numeric は数値で返す設定(src/lib/db/index.ts)に合わせて、型を書き換える。
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadEnvLocal } from "./lib/cli-env.mjs";

const webRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
loadEnvLocal(".env.local");
const url = process.env.DATABASE_ADMIN_URL;
if (!url || !/@(127\.0\.0\.1|localhost):/.test(url)) throw new Error("DATABASE_ADMIN_URL がローカルではありません");

const out = path.join(webRoot, "src/lib/db/schema.ts");
execFileSync("npx", ["kysely-codegen", "--url", url, "--out-file", out, "--include-pattern", "public.*"], { cwd: webRoot, stdio: "inherit", shell: true });

const replacements = [
  [/export type Timestamp = ColumnType<Date, Date \| string, Date \| string>;/, "export type Timestamp = ColumnType<string, Date | string, Date | string>;"],
  [/export type Int8 = ColumnType<string, bigint \| number \| string, bigint \| number \| string>;/, "export type Int8 = ColumnType<number, bigint | number | string, bigint | number | string>;"],
  [/export type Numeric = ColumnType<string, number \| string, number \| string>;/, "export type Numeric = ColumnType<number, number | string, number | string>;"],
];
let text = readFileSync(out, "utf8");
for (const [from, to] of replacements) {
  if (from.test(text)) text = text.replace(from, to);
}
writeFileSync(out, "// このファイルは scripts/db-types.mjs が生成する。手で書き換えないこと\n" + text);
console.log(`書きました: ${out}`);
