/**
 * 環境変数の取得口。値が無いときはどの変数が足りないかが分かるエラーにする。
 * ビルド時ではなく実際に使う時点(リクエスト時)に評価するため、関数で包んでいる。
 */
function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`環境変数 ${name} が設定されていません`);
  return value;
}

export const env = {
  /** サーバーから Supabase への接続先。INTERNAL_SUPABASE_URL があれば(同じサーバーの中の Supabase)そちらへ直接つなぐ */
  supabaseUrl: () => process.env.INTERNAL_SUPABASE_URL || required("NEXT_PUBLIC_SUPABASE_URL"),
  /** ブラウザが使う公開の Supabase の URL。ログインの Cookie の名前もここから作る */
  publicSupabaseUrl: () => required("NEXT_PUBLIC_SUPABASE_URL"),
  supabaseAnonKey: () => required("NEXT_PUBLIC_SUPABASE_ANON_KEY"),
  supabaseServiceRoleKey: () => required("SUPABASE_SERVICE_ROLE_KEY"),
  /** Web が PostgreSQL に直接つなぐ接続文字列(ロール ttech_web) */
  databaseUrl: () => required("DATABASE_URL"),

  r2AccountId: () => required("R2_ACCOUNT_ID"),
  r2AccessKeyId: () => required("R2_ACCESS_KEY_ID"),
  r2SecretAccessKey: () => required("R2_SECRET_ACCESS_KEY"),
  r2Bucket: () => required("R2_BUCKET"),
  /** テスト用: R2 の代わりにつなぐ S3 互換の接続先(例: http://127.0.0.1:59000)。本番では設定しない */
  r2Endpoint: () => process.env.R2_ENDPOINT?.replace(/\/+$/, "") || null,

  /** GitHub Actions(APK検査)からの結果通知を検証する共有シークレット */
  scanWebhookSecret: () => required("SCAN_WEBHOOK_SECRET"),
  /** 検査ワークフローを起動するための GitHub トークン(repo の Actions:write 権限) */
  githubDispatchToken: () => process.env.GITHUB_DISPATCH_TOKEN ?? "",
  githubRepo: () => process.env.GITHUB_REPO ?? "",

  /** ストアアプリ自身の packageName(/download でだけ直接ダウンロードさせる) */
  storePackageName: () => process.env.STORE_PACKAGE_NAME ?? "com.kawamonn.store",
  /** ダウンロードの重複カウント判定に使う端末IDのハッシュ用ソルト */
  deviceHashSalt: () => required("DEVICE_HASH_SALT"),
  /** DB(pg_net)から /api/internal/notify を呼ぶときの共有シークレット */
  notifyWebhookSecret: () => required("NOTIFY_WEBHOOK_SECRET"),
  /** 運営へのメール通知(Resend)。未設定なら通知は送られない(503を返すだけで、他の機能には影響しない) */
  resendApiKey: () => process.env.RESEND_API_KEY ?? "",
  adminNotifyEmail: () => process.env.ADMIN_NOTIFY_EMAIL ?? "",
  /** 差出人。ドメイン未認証のうちは Resend の onboarding@resend.dev(自分のアカウントのメール宛にだけ送れる) */
  mailFrom: () => process.env.MAIL_FROM || "T-tech Store <onboarding@resend.dev>",
  siteUrl: () => process.env.NEXT_PUBLIC_SITE_URL ?? "https://store.kawamonn.com",

  // ---- ログイン(Better Auth。フェーズ4)
  /** Better Auth が DB につなぐ接続文字列(ロール ttech_auth) */
  authDatabaseUrl: () => required("AUTH_DATABASE_URL"),
  /** セッションの署名などに使う秘密の値 */
  betterAuthSecret: () => required("BETTER_AUTH_SECRET"),
  googleClientId: () => required("GOOGLE_CLIENT_ID"),
  googleClientSecret: () => required("GOOGLE_CLIENT_SECRET"),
  /** TOTP の秘密鍵を暗号化する鍵(32バイトを16進の64文字で) */
  mfaEncryptionKey: () => {
    const v = required("MFA_ENCRYPTION_KEY");
    if (!/^[0-9a-fA-F]{64}$/.test(v)) throw new Error("環境変数 MFA_ENCRYPTION_KEY は16進の64文字にしてください");
    return v;
  },
  /** true ならメールアドレスの確認をせずに登録を終える(今の Supabase の autoconfirm に合わせる) */
  authAutoconfirm: () => process.env.AUTH_AUTOCONFIRM === "true",
  /** 移行の途中だけ: Supabase Auth のトークンも受け付ける(古い版のアプリのため。フェーズ4の最後に外す) */
  legacySupabaseAuth: () => process.env.LEGACY_SUPABASE_AUTH === "1",
  /** Better Auth の回数制限(ログイン・登録の総当たりを防ぐ)。手元のテストだけ off にする */
  authRateLimit: () => process.env.AUTH_RATE_LIMIT !== "off",
};
