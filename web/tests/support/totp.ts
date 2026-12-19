import { generate } from "otplib";

const lastStep = new Map<string, number>();

/**
 * 同じ秘密鍵で、前回より必ず後の時間枠のコードを生成する。
 * サーバー(src/lib/mfa.ts)は前後 1 枠(±30秒)を許容し afterTimeStep で単調増加を求めるため、
 * 同じ 30 秒枠内でも cur-1 → cur → cur+1 の最大 3 枠を待機なしで順番に使える。
 */
export async function freshTotp(secret: string): Promise<string> {
  for (;;) {
    const nowMs = Date.now();
    const cur = Math.floor(nowMs / 30000);
    const remMs = 30000 - (nowMs % 30000);
    // 枠の切り替わり直前(残り 3 秒未満)は cur-1 がサーバー到達時に範囲外になり得るため cur から始める
    const minStep = remMs >= 3000 ? cur - 1 : cur;
    const maxStep = cur + 1;
    const prev = lastStep.get(secret);
    const next = prev === undefined ? minStep : Math.max(minStep, prev + 1);
    if (next <= maxStep) {
      lastStep.set(secret, next);
      return generate({ secret, epoch: next * 30 });
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
}
