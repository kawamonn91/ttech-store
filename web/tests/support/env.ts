import { readFileSync } from "node:fs";
import path from "node:path";

export const webRoot = path.resolve(__dirname, "../..");

/** web/.env.local を読む(process.env には書かない) */
export function readLocalEnv(): Record<string, string> {
  const text = readFileSync(path.join(webRoot, ".env.local"), "utf8");
  const out: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    if (!line.includes("=") || line.startsWith("#")) continue;
    const i = line.indexOf("=");
    out[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
  return out;
}

const LOCAL = /^(127\.0\.0\.1|localhost)$/;

/** 本番や外部に書き込まないための確認。1つでも外れたら例外 */
export function assertLocal(env: Record<string, string>): void {
  for (const key of ["NEXT_PUBLIC_SUPABASE_URL", "DATABASE_URL", "DATABASE_ADMIN_URL", "R2_ENDPOINT", "NEXT_PUBLIC_SITE_URL"]) {
    const value = env[key];
    if (!value) continue;
    const host = new URL(value.replace(/^postgres(ql)?:/, "http:")).hostname;
    if (!LOCAL.test(host)) throw new Error(`${key} がローカルを向いていません。テストを中止します`);
  }
  for (const key of ["GITHUB_DISPATCH_TOKEN", "RESEND_API_KEY"]) {
    if (env[key]) throw new Error(`${key} が設定されています。テストでは空にしてください`);
  }
}
