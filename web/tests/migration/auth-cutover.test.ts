import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { supabaseAuthDriver } from "../support/auth-driver";
import { assertLocal, readLocalEnv, webRoot } from "../support/env";

/**
 * マイグレーション B(Supabase Auth のユーザーを Better Auth に移す)を、B の手前まで入れた手元の DB で流して確かめる。
 * パスワードは、Better Auth を(Web を起動せずに)このプロセスの中で呼んで、同じパスワードでログインできることを見る。
 */
const env = readLocalEnv();
assertLocal(env);
const MIGRATIONS = path.join(webRoot, "..", "supabase", "migrations");
const B = "20261206000100_auth_cutover.sql";
const BEFORE_B = "20261206000000";
const DOWN = path.join(webRoot, "..", "supabase", "rollback", "20261206000100_auth_cutover.down.sql");
const PASSWORD = "Migrate-password-1!";
const GOOGLE_SUB = "109876543210987654321";

let db: pg.Client;
const ids: { user: string; admin: string; google: string } = { user: "", admin: "", google: "" };

async function runFile(file: string): Promise<void> {
  await db.query(readFileSync(file, "utf8"));
}

beforeAll(async () => {
  // B の手前まで入れた DB を作る(CLI の --version を使う)
  execFileSync("npx", ["supabase", "db", "reset", "--workdir", "..", "--version", BEFORE_B], { cwd: webRoot, stdio: "pipe", shell: true });
  db = new pg.Client({ connectionString: env.DATABASE_ADMIN_URL });
  await db.connect();
  await runFile(path.join(webRoot, "tests/support/db-roles.sql"));
  expect((await db.query(`select count(*)::int as n from public.ba_user`)).rows[0].n).toBe(0);

  // Supabase Auth で、パスワードのユーザー2人(1人は TOTP 登録済みの管理者)と、Google の紐づけのあるユーザー1人を作る
  const supa = supabaseAuthDriver({ url: env.NEXT_PUBLIC_SUPABASE_URL, anonKey: env.NEXT_PUBLIC_SUPABASE_ANON_KEY, serviceRoleKey: env.SUPABASE_SERVICE_ROLE_KEY });
  const user = { email: "mig-user@example.test", password: PASSWORD };
  const admin = { email: "mig-admin@example.test", password: PASSWORD };
  ids.user = await supa.createUser({ ...user, displayName: "移行ユーザー" });
  ids.admin = await supa.createUser({ ...admin, displayName: "移行管理者" });
  await db.query(`update public.profiles set role = 'admin' where id = $1`, [ids.admin]);
  await supa.enrollTotp(admin);
  ids.google = await supa.createUser({ email: "mig-google@example.test", password: "unused-Password-1!", displayName: "Google の人" });
  await db.query(
    `insert into auth.identities (provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
     values ($1, $2, jsonb_build_object('sub', $1::text, 'email', 'mig-google@example.test'), 'google', now(), now(), now())`,
    [GOOGLE_SUB, ids.google],
  );

  await runFile(path.join(MIGRATIONS, B));

  // Better Auth をこのプロセスで使う(Web と同じ設定を、手元の .env.local から)
  for (const k of ["AUTH_DATABASE_URL", "BETTER_AUTH_SECRET", "MFA_ENCRYPTION_KEY", "AUTH_AUTOCONFIRM", "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "NEXT_PUBLIC_SITE_URL", "SITE_URL", "AUTH_RATE_LIMIT", "DATABASE_URL"]) {
    if (env[k] !== undefined) process.env[k] = env[k];
  }
}, 600_000);

afterAll(async () => {
  await db?.end();
  const g = globalThis as unknown as { ttechAuthPool?: pg.Pool };
  await g.ttechAuthPool?.end();
  // 次のテストのために、全部のマイグレーションを入れた DB に戻す
  execFileSync("npx", ["supabase", "db", "reset", "--workdir", ".."], { cwd: webRoot, stdio: "pipe", shell: true });
}, 600_000);

describe("マイグレーション B", () => {
  it("全員が ba_user にいて、プロフィールの外部キーは ba_user を指す", async () => {
    const { rows } = await db.query(`select id, email, "emailVerified" from public.ba_user order by email`);
    expect(rows.map((r) => r.id).sort()).toEqual([ids.user, ids.admin, ids.google].sort());
    expect(rows.every((r) => r.emailVerified)).toBe(true);
    const fk = await db.query(
      `select confrelid::regclass::text as target from pg_constraint where conname = 'profiles_id_fkey'`,
    );
    expect(fk.rows[0].target).toBe("ba_user");
  });

  it("パスワードのユーザーは、Better Auth で同じパスワードでログインできる(bcrypt のまま)", async () => {
    const { auth } = await import("../../src/lib/auth");
    for (const email of ["mig-user@example.test", "mig-admin@example.test"]) {
      const r = await auth().api.signInEmail({ body: { email, password: PASSWORD } });
      expect(r.user.email).toBe(email);
      await expect(auth().api.signInEmail({ body: { email, password: "wrong-Password-1!" } })).rejects.toThrow();
    }
    const { rows } = await db.query(`select password from public.ba_account where "userId" = $1 and "providerId" = 'credential'`, [ids.user]);
    expect(rows[0].password).toMatch(/^\$2[aby]\$/);
  });

  it("Google の人は ba_account に google の行がある(accountId は元の provider_id)", async () => {
    const { rows } = await db.query(`select "accountId" from public.ba_account where "userId" = $1 and "providerId" = 'google'`, [ids.google]);
    expect(rows).toEqual([{ accountId: GOOGLE_SUB }]);
  });

  it("管理者は mfa_totp が空なので、aal1 でも is_admin()(設定し直すまでの状態)", async () => {
    expect((await db.query(`select count(*)::int as n from public.mfa_totp`)).rows[0].n).toBe(0);
    await db.query("begin");
    try {
      await db.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ role: "authenticated", sub: ids.admin, aal: "aal1" })]);
      expect((await db.query(`select public.is_admin() as ok`)).rows[0].ok).toBe(true);
    } finally {
      await db.query("rollback");
    }
  });

  it("admin_list_users が全員を返し、ログイン方法を読める", async () => {
    await db.query("begin");
    try {
      await db.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ role: "authenticated", sub: ids.admin, aal: "aal1" })]);
      const { rows } = await db.query(`select id, provider from public.admin_list_users(null)`);
      const byId = Object.fromEntries(rows.map((r) => [r.id, r.provider]));
      expect(byId).toEqual({ [ids.user]: "email", [ids.admin]: "email", [ids.google]: "google" });
    } finally {
      await db.query("rollback");
    }
  });

  it("down.sql で元に戻り、もう一度 B を流しても成功する", async () => {
    await runFile(DOWN);
    expect((await db.query(`select count(*)::int as n from public.ba_user`)).rows[0].n).toBe(0);
    const fk = await db.query(`select confrelid::regclass::text as target from pg_constraint where conname = 'profiles_id_fkey'`);
    expect(fk.rows[0].target).toBe("auth.users");
    expect((await db.query(`select count(*)::int as n from public.profiles where id = any($1)`, [[ids.user, ids.admin, ids.google]])).rows[0].n).toBe(3);
    await runFile(path.join(MIGRATIONS, B));
    expect((await db.query(`select count(*)::int as n from public.ba_user`)).rows[0].n).toBe(3);
  });
});
