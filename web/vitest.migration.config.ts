import path from "node:path";
import { defineConfig } from "vitest/config";

// ログインの移行(マイグレーション B)のテスト。手元の DB を作り直すので、API テストと同時に流さない
export default defineConfig({
  resolve: { alias: { "@": path.resolve(__dirname, "src") } },
  test: {
    include: ["tests/migration/**/*.test.ts"],
    fileParallelism: false,
    testTimeout: 120_000,
    hookTimeout: 600_000,
  },
});
