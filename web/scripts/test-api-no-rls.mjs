// API テストを、DB の RLS を切った状態で動かす(フェーズ7 の 7-3)。Windows でも CI でも同じコマンドで動くように、
// 環境変数を設定してから vitest を起動する。引数はそのまま vitest に渡す。
import { spawnSync } from "node:child_process";

const result = spawnSync("npx", ["vitest", "run", "--config", "vitest.api.config.ts", ...process.argv.slice(2)], {
  stdio: "inherit",
  shell: true,
  env: { ...process.env, DISABLE_RLS: "1" },
});
process.exit(result.status ?? 1);
