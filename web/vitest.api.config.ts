import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { alias: { "@": path.resolve(__dirname, "src") } },
  test: {
    include: ["tests/api/**/*.test.ts", "tests/support/**/*.test.ts"],
    globalSetup: ["tests/support/global-setup.ts"],
    fileParallelism: false,
    // 既定の表示は、ファイルの中のテストが全部終わるまで何も出さない。権限の表(authz.test.ts)は数分かかり
    // 止まって見えるので、1件終わるごとに出す
    reporters: process.env.GITHUB_ACTIONS ? ["verbose", "github-actions"] : ["verbose"],
    testTimeout: 60_000,
    hookTimeout: 300_000,
  },
});
