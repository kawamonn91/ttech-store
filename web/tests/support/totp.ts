import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { generate } from "otplib";

const STEPS_FILE = path.join(tmpdir(), "ttech-store-totp-steps.json");
const lastStep = new Map<string, number>();

function secretKey(secret: string): string {
  return createHash("sha256").update(secret).digest("hex").slice(0, 16);
}

function readPersistedSteps(): Record<string, number> {
  try {
    const raw = JSON.parse(readFileSync(STEPS_FILE, "utf8")) as Record<string, unknown>;
    const out: Record<string, number> = {};
    for (const [k, v] of Object.entries(raw)) {
      if (typeof v === "number" && Number.isFinite(v)) out[k] = v;
    }
    return out;
  } catch {
    return {};
  }
}

function writePersistedSteps(steps: Record<string, number>): void {
  try {
    writeFileSync(STEPS_FILE, JSON.stringify(steps), "utf8");
  } catch {
    // 一時ファイルへの書き込み失敗はテスト全体の致命傷にしない
  }
}

/**
 * 同じ秘密鍵で、前回より必ず後の時間枠のコードを生成する。
 * サーバー(src/lib/mfa.ts)は前後 1 枠(±30秒)を許容し afterTimeStep で単調増加を求めるため、
 * 同じ 30 秒枠内でも cur-1 → cur → cur+1 の最大 3 枠を待機なしで順番に使える。
 * global-setup と各テストワーカーでプロセスが分かれても単調増加を保つため一時ファイルにも記録する。
 */
export async function freshTotp(secret: string): Promise<string> {
  const key = secretKey(secret);
  for (;;) {
    const nowMs = Date.now();
    const cur = Math.floor(nowMs / 30000);
    const remMs = 30000 - (nowMs % 30000);
    // 枠の切り替わり直前(残り 3 秒未満)は cur-1 がサーバー到達時に範囲外になり得るため cur から始める
    const minStep = remMs >= 3000 ? cur - 1 : cur;
    const maxStep = cur + 1;
    const persisted = readPersistedSteps();
    const memPrev = lastStep.get(key);
    const filePrev = persisted[key];
    const prev =
      memPrev !== undefined && filePrev !== undefined
        ? Math.max(memPrev, filePrev)
        : (memPrev ?? filePrev);
    const next = prev === undefined ? minStep : Math.max(minStep, prev + 1);
    if (next <= maxStep) {
      lastStep.set(key, next);
      persisted[key] = next;
      writePersistedSteps(persisted);
      return generate({ secret, epoch: next * 30 });
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
}
