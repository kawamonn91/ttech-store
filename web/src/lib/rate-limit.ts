/**
 * 失敗・試行回数の制限(プロセスの中だけで数える。Web は raspi1 の1つのプロセスなのでこれで足りる)。
 * ログインのパスワード・TOTP・新規登録・フレンドコード検索の総当たりを防ぐ。成功しても数え直さない(窓が過ぎるまで待つ)。
 */
const MAX_BUCKETS = 10_000;
const buckets = new Map<string, { timestamps: number[]; windowMs: number }>();

export interface Limit {
  /** 窓の長さ(ミリ秒) */
  windowMs: number;
  /** 窓の中で許す失敗・試行の回数 */
  max: number;
}

export const PASSWORD_LIMIT: Limit = { windowMs: 15 * 60_000, max: 10 };
export const PASSWORD_IP_LIMIT: Limit = { windowMs: 15 * 60_000, max: 30 };
export const SIGNUP_IP_LIMIT: Limit = { windowMs: 15 * 60_000, max: 20 };
export const TOTP_LIMIT: Limit = { windowMs: 5 * 60_000, max: 5 };
export const TOTP_IP_LIMIT: Limit = { windowMs: 5 * 60_000, max: 15 };
export const FRIEND_CODE_LIMIT: Limit = { windowMs: 5 * 60_000, max: 30 };

/** Cloudflare 経由のクライアント IP を返す（取得できない場合は "unknown"） */
export function clientIp(request: Request): string {
  const cf = request.headers.get("cf-connecting-ip")?.trim();
  if (cf) return cf;
  const xff = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return xff || "unknown";
}

function pruneBuckets(now: number): void {
  if (buckets.size < MAX_BUCKETS) return;
  for (const [k, entry] of buckets) {
    const alive = entry.timestamps.filter((t) => now - t < entry.windowMs);
    if (alive.length === 0) buckets.delete(k);
    else entry.timestamps = alive;
  }
  while (buckets.size >= MAX_BUCKETS) {
    const oldest = buckets.keys().next().value;
    if (oldest === undefined) break;
    buckets.delete(oldest);
  }
}

function recent(key: string, limit: Limit, now: number): number[] {
  const list = (buckets.get(key)?.timestamps ?? []).filter((t) => now - t < limit.windowMs);
  if (list.length) buckets.set(key, { timestamps: list, windowMs: limit.windowMs });
  else buckets.delete(key);
  return list;
}

/** 失敗が上限に達していれば true(この要求を断る) */
export function isLimited(key: string, limit: Limit, now = Date.now()): boolean {
  return recent(key, limit, now).length >= limit.max;
}

export function recordFailure(key: string, limit: Limit, now = Date.now()): void {
  const next = [...recent(key, limit, now), now];
  if (!buckets.has(key)) pruneBuckets(now);
  buckets.set(key, { timestamps: next, windowMs: limit.windowMs });
}

/** テスト用 */
export function resetLimits(): void {
  buckets.clear();
}
