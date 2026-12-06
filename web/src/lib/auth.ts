import bcrypt from "bcryptjs";
import { betterAuth } from "better-auth";
import { hashPassword, verifyPassword } from "better-auth/crypto";
import { nextCookies } from "better-auth/next-js";
import { bearer } from "better-auth/plugins";
import pg from "pg";
import { env } from "./env";
import { sendVerificationMail } from "./mail";

/**
 * ログイン(Better Auth)。ユーザー・パスワード・Google・セッション(Web は Cookie、アプリは Bearer)を任せる。
 * 2段階認証(TOTP)は自前(src/lib/mfa.ts)で、セッションの aal を上げる。
 * 表は ba_user・ba_session・ba_account・ba_verification(db/archive/supabase-migrations/20261206000000_better_auth_tables.sql)。
 * 名前はこの版(docs/supabase-removal/better-auth-notes.md)で確かめたもの。
 */
const globalForAuth = globalThis as unknown as { ttechAuthPool?: pg.Pool };

/** Better Auth 用の DB の接続(ロール ttech_auth)。開発中の再読み込みで増えないよう、1つを使い回す */
export function authPool(): pg.Pool {
  globalForAuth.ttechAuthPool ??= new pg.Pool({ connectionString: env.authDatabaseUrl(), max: 5, options: "-c TimeZone=UTC" });
  return globalForAuth.ttechAuthPool;
}

function createAuth() {
  const pool = authPool();
  return betterAuth({
    database: pool,
    secret: env.betterAuthSecret(),
    baseURL: env.siteUrl(),
    user: { modelName: "ba_user" },
    session: {
      modelName: "ba_session",
      expiresIn: 60 * 60 * 24 * 30, // 30日(アプリで何度もログインし直さずに済むように)
      updateAge: 60 * 60 * 24, // 1日ごとに期限を延ばす
      additionalFields: { aal: { type: "string", defaultValue: "aal1", input: false } },
    },
    account: { modelName: "ba_account", accountLinking: { enabled: true, trustedProviders: ["google"] } },
    verification: { modelName: "ba_verification" },
    advanced: { database: { generateId: () => crypto.randomUUID() } },
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: !env.authAutoconfirm(),
      password: {
        hash: (password) => hashPassword(password),
        // Supabase から移したパスワードは bcrypt($2a$/$2b$)。新しく設定したものは Better Auth の形式
        verify: async ({ hash, password }) => (hash.startsWith("$2") ? bcrypt.compare(password, hash) : verifyPassword({ hash, password })),
      },
    },
    emailVerification: { sendVerificationEmail: async ({ user, url }) => sendVerificationMail(user.email, url) },
    socialProviders: { google: { clientId: env.googleClientId(), clientSecret: env.googleClientSecret() } },
    databaseHooks: {
      user: {
        create: {
          // メールの確認をしない設定(手元の検証環境)では、Supabase の頃と同じく確認済みとして作る
          before: async (user) => (env.authAutoconfirm() ? { data: { ...user, emailVerified: true } } : undefined),
        },
      },
      session: {
        create: {
          // BAN 中のユーザーにはセッションを作らない(ログインできない)
          before: async (session) => {
            const { rows } = await pool.query("select banned_at from public.profiles where id = $1", [session.userId]);
            if (rows[0]?.banned_at) return false;
          },
        },
      },
    },
    // 本番では、同じ IP からのログイン・登録の回数を絞る(既定の決まり。IP は cloudflared が付ける X-Forwarded-For)
    rateLimit: { enabled: env.authRateLimit() },
    plugins: [bearer(), nextCookies()],
  });
}

type Auth = ReturnType<typeof createAuth>;
const globalAuth = globalThis as unknown as { ttechAuth?: Auth };

/** Better Auth の本体。環境変数はビルドのときではなく、初めて使うときに読む */
export function auth(): Auth {
  globalAuth.ttechAuth ??= createAuth();
  return globalAuth.ttechAuth;
}
