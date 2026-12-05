import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { LEGACY_SUPABASE_HOST, loadEnvLocal } from "./cli-env.mjs";
import { databaseUrl } from "./db.mjs";

describe("loadEnvLocal", () => {
  afterEach(() => {
    delete process.env.TTECH_TEST_VALUE;
    delete process.env.TTECH_ENV_FILE;
  });

  it("TTECH_ENV_FILE で指定したファイルを読む", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "cli-env-"));
    const file = path.join(dir, "test.env");
    writeFileSync(file, "TTECH_TEST_VALUE=from-file\n");
    process.env.TTECH_ENV_FILE = file;
    expect(loadEnvLocal()).toBe(file);
    expect(process.env.TTECH_TEST_VALUE).toBe("from-file");
  });

  it("すでに設定されている環境変数は上書きしない", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "cli-env-"));
    const file = path.join(dir, "test.env");
    writeFileSync(file, "TTECH_TEST_VALUE=from-file\n");
    process.env.TTECH_TEST_VALUE = "already";
    loadEnvLocal(file);
    expect(process.env.TTECH_TEST_VALUE).toBe("already");
  });

  it("ファイルが無ければ null を返す", () => {
    expect(loadEnvLocal(path.join(tmpdir(), "does-not-exist.env"))).toBeNull();
  });
});

describe("databaseUrl(DB の接続先の確認)", () => {
  const legacy = `postgres://postgres:x@db.${LEGACY_SUPABASE_HOST}:5432/postgres`;

  it("旧クラウド Supabase を指していたらエラーで止める(本番へ勝手に切り替えない)", () => {
    expect(() => databaseUrl({ DATABASE_URL: legacy })).toThrow("誤登録防止ガード");
  });

  it("ALLOW_LEGACY_SUPABASE を付ければ旧環境にもつなげる", () => {
    expect(databaseUrl({ DATABASE_URL: legacy, ALLOW_LEGACY_SUPABASE: "1" })).toBe(legacy);
  });

  it("トンネルの接続先はそのまま使う", () => {
    const url = "postgres://ttech_web:x@127.0.0.1:54329/postgres";
    expect(databaseUrl({ DATABASE_URL: url })).toBe(url);
  });

  it("DATABASE_URL が無ければエラー", () => {
    expect(() => databaseUrl({})).toThrow();
  });
});
