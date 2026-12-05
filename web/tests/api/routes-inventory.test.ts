import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { webRoot } from "../support/env";
import { MATRIX } from "./authz-matrix";

const API_ROOT = path.join(webRoot, "src", "app", "api");
/** 表で網羅しないルート。Better Auth の内部のルート(中身は Better Auth が決める)は、ログインのテスト(tests/api/auth/)で確かめる */
const EXCLUDED = new Set(["auth/[...all]"]);

function routeFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return routeFiles(full);
    return name === "route.ts" ? [full] : [];
  });
}

/** src/app/api の全ルート × 全メソッド(API を足したときに、権限の表を書き忘れないように) */
function inventory(): string[] {
  return routeFiles(API_ROOT).flatMap((file) => {
    const route = path.relative(API_ROOT, path.dirname(file)).split(path.sep).join("/");
    if (EXCLUDED.has(route)) return [];
    // export async function GET(...) と export const GET = ... の両方の形
    const methods = [...readFileSync(file, "utf8").matchAll(/export (?:async function|const) (GET|POST|PUT|PATCH|DELETE)\b/g)].map((m) => m[1]);
    return methods.map((m) => `${m} ${route}`);
  }).sort();
}

describe("権限の表の漏れ", () => {
  it("すべてのルートとメソッドが、表に1行以上ある", () => {
    const covered = new Set(MATRIX.map((r) => `${r.method} ${r.route}`));
    expect(inventory().filter((x) => !covered.has(x))).toEqual([]);
  });

  it("表に、存在しないルートが無い", () => {
    const all = new Set(inventory());
    expect([...new Set(MATRIX.map((r) => `${r.method} ${r.route}`))].filter((x) => !all.has(x))).toEqual([]);
  });
});
