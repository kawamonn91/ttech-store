import { beforeEach, describe, expect, it } from "vitest";
import { isLimited, recordFailure, resetLimits } from "./rate-limit";

const LIMIT = { windowMs: 60_000, max: 3 };
beforeEach(() => resetLimits());

describe("失敗の回数の制限", () => {
  it("上限に達したら断り、窓が過ぎたら戻る", () => {
    for (let i = 0; i < 3; i++) {
      expect(isLimited("k", LIMIT, 1000 + i)).toBe(false);
      recordFailure("k", LIMIT, 1000 + i);
    }
    expect(isLimited("k", LIMIT, 2000)).toBe(true);
    expect(isLimited("other", LIMIT, 2000)).toBe(false);
    expect(isLimited("k", LIMIT, 1000 + 60_000 + 3)).toBe(false);
  });
});
