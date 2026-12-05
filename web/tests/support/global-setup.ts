import { spawn, execFileSync, type ChildProcess } from "node:child_process";
import { openSync } from "node:fs";
import path from "node:path";
import { assertLocal, readLocalEnv, webRoot } from "./env";
import { startFakeR2 } from "./fake-r2";
import { prepareDatabase, setupFixtures } from "./fixtures";

export const BASE_URL = "http://127.0.0.1:3100";

async function waitReady(url: string, timeoutMs: number): Promise<void> {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    try {
      if ((await fetch(url)).status === 200) return;
    } catch {
      // まだ起動していない
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`${url} が ${timeoutMs / 1000} 秒以内に 200 を返しませんでした(tests/.server.log を確認)`);
}

/** API テストの前に: 安全確認 → 偽の R2 → DB の作り直し → ビルド → Next.js の起動 → 人物とデータ(Web の API でユーザーを作るため、起動のあと) */
export default async function setup(): Promise<() => Promise<void>> {
  const local = readLocalEnv();
  assertLocal(local);
  const r2 = await startFakeR2(59000);
  await prepareDatabase();

  const childEnv = { ...process.env, ...local, NODE_ENV: "production" } as NodeJS.ProcessEnv;
  if (process.env.SKIP_BUILD !== "1") {
    const build = () => execFileSync("npx", ["next", "build"], { cwd: webRoot, env: childEnv, stdio: "pipe", shell: true });
    try {
      build();
    } catch {
      // Next.js は、AI のエージェントから動かしたと判断すると、更新の案内のために最初の1回のビルドを止めることがある
      // (next/dist/lib/upgrade/nudge.js。5分以内のやり直しは通る)。1回だけやり直し、それでも失敗したらそのまま失敗にする
      build();
    }
  }
  const log = openSync(path.join(webRoot, "tests", ".server.log"), "w");
  const server: ChildProcess = spawn("npx", ["next", "start", "-p", "3100", "-H", "127.0.0.1"], {
    cwd: webRoot, env: childEnv, stdio: ["ignore", log, log], shell: true,
  });
  try {
    await waitReady(`${BASE_URL}/api/v1/categories`, 60_000);
    await setupFixtures({ full: true });
  } catch (e) {
    killTree(server);
    await r2.stop();
    throw e;
  }

  return async () => {
    killTree(server);
    await r2.stop();
  };
}

/** shell: true で起動したので、子のプロセスまでまとめて止める */
function killTree(child: ChildProcess): void {
  if (!child.pid) return;
  if (process.platform === "win32") {
    try { execFileSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" }); } catch { /* 止まっている */ }
  } else {
    child.kill("SIGTERM");
  }
}
