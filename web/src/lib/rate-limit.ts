/**
 * 失敗の回数の制限(プロセスの中だけで数える。Web は raspi1 の1つのプロセスなのでこれで足りる)。
 * ログインのパスワードと TOTP のコードの総当たりを防ぐ。成功しても数え直さない(窓が過ぎるまで待つ)。
 */
const buckets = new Map<string, number[]>();

export interface Limit {
  /** 窓の長さ(ミリ秒) */
  windowMs: number;
  /** 窓の中で許す失敗の回数 */
  max: number;
}

export const PASSWORD_LIMIT: Limit = { windowMs: 15 * 60_000, max: 10 };
export const TOTP_LIMIT: Limit = { windowMs: 5 * 60_000, max: 5 };

function recent(key: string, limit: Limit, now: number): number[] {
  const list = (buckets.get(key) ?? []).filter((t) => now - t < limit.windowMs);
  if (list.length) buckets.set(key, list);
  else buckets.delete(key);
  return list;
}

/** 失敗が上限に達していれば true(この要求を断る) */
export function isLimited(key: string, limit: Limit, now = Date.now()): boolean {
  return recent(key, limit, now).length >= limit.max;
}

export function recordFailure(key: string, limit: Limit, now = Date.now()): void {
  buckets.set(key, [...recent(key, limit, now), now]);
}

/** テスト用 */
export function resetLimits(): void {
  buckets.clear();
}
