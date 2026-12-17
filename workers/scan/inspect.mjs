// APK 検査ワーカー(GitHub Actions / ローカルの両方で動く。外部依存なし)
//
// 入力(環境変数):
//   RELEASE_ID          対象リリースのID
//   DOWNLOAD_URL        APK を取得する署名付きURL(サーバーが発行した期限付き)
//   CALLBACK_URL        検査結果を POST する先(/api/internal/releases/:id/scan)
//   SCAN_WEBHOOK_SECRET 結果に HMAC 署名を付ける共有シークレット
//   VT_API_KEY          (任意) VirusTotal API キー。無ければウイルススキャンは skipped
//   ANDROID_HOME        aapt2 / apksigner を探す Android SDK の場所
//
// やること: SHA-256 算出 → apksigner で署名検証・証明書取得 → aapt2 で package/version/権限取得
//           → VirusTotal 照会 → 結果を署名付きで POST。失敗時も { error } を POST して却下扱いにする。

import { createHash, createHmac } from "node:crypto";
import { execFile } from "node:child_process";
import { createReadStream, createWriteStream, existsSync, readdirSync, statSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { collectFacts, emptyFacts } from "./facts.mjs";

const run = promisify(execFile);
const isWin = process.platform === "win32";

function need(name) {
  const v = process.env[name];
  if (!v) throw new Error(`環境変数 ${name} が未設定です`);
  return v;
}

/** Android SDK の build-tools から最新版の実行ファイルを探す */
export function findBuildTool(name) {
  const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT;
  if (!sdk) throw new Error("ANDROID_HOME が未設定です");
  const root = join(sdk, "build-tools");
  if (!existsSync(root)) throw new Error(`${root} がありません(Android SDK build-tools をインストールしてください)`);
  const versions = readdirSync(root)
    .filter((d) => statSync(join(root, d)).isDirectory())
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
    .reverse();
  const exe = (n) => (isWin ? `${n}.exe` : n);
  const file = name === "apksigner" ? (isWin ? "apksigner.bat" : "apksigner") : name === "dexdump" ? exe("dexdump") : exe("aapt2");
  for (const v of versions) {
    const p = join(root, v, file);
    if (existsSync(p)) return p;
  }
  throw new Error(`build-tools に ${file} が見つかりません`);
}

const MAX_DOWNLOAD_BYTES = 210 * 1024 * 1024; // 200MB 上限＋若干の余裕
const DOWNLOAD_TIMEOUT_MS = 120_000;
const CALLBACK_TIMEOUT_MS = 30_000;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isPrivateOrLocalHost(hostname) {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  return (
    h === "localhost" ||
    h === "127.0.0.1" ||
    h === "::1" ||
    h === "0.0.0.0" ||
    h.endsWith(".local") ||
    h.endsWith(".internal") ||
    /^10\./.test(h) ||
    /^192\.168\./.test(h) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(h) ||
    /^169\.254\./.test(h)
  );
}

/**
 * DOWNLOAD_URL と CALLBACK_URL を検証して SSRF や HMAC 署名付きペイロードの任意先送信を防ぐ。
 */
export function validateScanUrls(downloadUrl, callbackUrl, releaseId, opts = {}) {
  if (!UUID_RE.test(releaseId)) throw new Error("RELEASE_ID の形式が不正です");
  let dl;
  let cb;
  try {
    dl = new URL(downloadUrl);
  } catch {
    throw new Error("DOWNLOAD_URL が不正な URL です");
  }
  try {
    cb = new URL(callbackUrl);
  } catch {
    throw new Error("CALLBACK_URL が不正な URL です");
  }
  const allowLocal = opts.allowLocal ?? process.env.SCAN_ALLOW_LOCAL === "1";
  const allowedCbOrigins = (opts.allowedCallbackOrigins ?? process.env.SCAN_ALLOWED_CALLBACK_ORIGINS ?? "https://store.kawamonn.com")
    .split(",")
    .map((s) => s.trim().replace(/\/+$/, ""))
    .filter(Boolean);

  if (dl.protocol !== "https:" && !(allowLocal && dl.protocol === "http:")) {
    throw new Error("DOWNLOAD_URL は https のみ許可されています");
  }
  if (!allowLocal && isPrivateOrLocalHost(dl.hostname)) {
    throw new Error("DOWNLOAD_URL にローカルまたはプライベートアドレスは指定できません");
  }
  if (cb.protocol !== "https:" && !(allowLocal && cb.protocol === "http:")) {
    throw new Error("CALLBACK_URL は https のみ許可されています");
  }
  if (!allowLocal && !allowedCbOrigins.includes(cb.origin)) {
    throw new Error(`CALLBACK_URL のオリジンが許可リストに含まれていません (${cb.origin})`);
  }
  const expectedPath = `/api/internal/releases/${releaseId}/scan`;
  if (cb.pathname !== expectedPath) {
    throw new Error(`CALLBACK_URL のパスが不正です (${cb.pathname})`);
  }
  return { downloadUrl: dl.toString(), callbackUrl: cb.toString() };
}

async function download(url, dest) {
  const res = await fetch(url, { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS), redirect: "error" });
  if (!res.ok || !res.body) throw new Error(`APK のダウンロードに失敗しました (${res.status})`);
  const contentLen = Number(res.headers.get("content-length") || "0");
  if (contentLen > MAX_DOWNLOAD_BYTES) {
    throw new Error(`APK のサイズが上限を超えています (${contentLen} bytes)`);
  }
  let received = 0;
  const out = createWriteStream(dest);
  const src = Readable.fromWeb(res.body);
  src.on("data", (chunk) => {
    received += chunk.length;
    if (received > MAX_DOWNLOAD_BYTES) {
      src.destroy(new Error(`APK のダウンロードサイズが上限を超えました (${MAX_DOWNLOAD_BYTES} bytes)`));
    }
  });
  await pipeline(src, out);
}

export async function sha256(file) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest("hex");
}

/** `apksigner verify --print-certs` の出力から、検証結果と署名者の証明書 SHA-256 を取り出す */
export function parseApksigner(output) {
  const verified = /^Verifies$/m.test(output);
  // 出力形式は2通り: "Signer #1 certificate SHA-256 digest: ..."(-v なし)と
  // "V2 Signer: certificate SHA-256 digest: ..."(-v あり。v1/v2/v3 それぞれの行に同じ証明書が出る)
  const found = [
    ...output.matchAll(/^(?:Signer #\d+|V\d+(?:\.\d+)? Signer(?: \(minSdk=\d+\))?):? certificate SHA-256 digest: ([0-9a-fA-F]{64})\s*$/gm),
  ].map((m) => m[1].toLowerCase());
  return { verified, certs: [...new Set(found)] };
}

/** `apksigner verify -v --print-certs` の出力から、署名方式(v1/v2/v3)と証明書の持ち主(DN)を取り出す */
export function parseSignatureFacts(output) {
  const scheme = (v) => new RegExp(`Verified using ${v} scheme[^\n]*: true`, "i").test(output);
  const dn = output.match(/certificate DN: (.+)$/m);
  return { v1: scheme("v1"), v2: scheme("v2"), v3: scheme("v3(?:\\.1)?"), subject: dn ? dn[1].trim().slice(0, 300) : undefined };
}

/** `aapt2 dump badging` の出力から package / version / SDK / 権限を取り出す */
export function parseBadging(output) {
  const pkg = output.match(/^package: name='([^']+)' versionCode='(\d+)' versionName='([^']*)'/m);
  if (!pkg) return null;
  const num = (re) => {
    const m = output.match(re);
    return m ? Number(m[1]) : undefined;
  };
  const permissions = [...output.matchAll(/^uses-permission(?:-sdk-\d+)?: name='([^']+)'/gm)].map((m) => m[1]);
  return {
    packageName: pkg[1],
    versionCode: Number(pkg[2]),
    versionName: pkg[3],
    // 新しい aapt2 は minSdkVersion、古いものは sdkVersion と出力する
    minSdk: num(/^(?:minSdkVersion|sdkVersion):'(\d+)'/m),
    targetSdk: num(/^targetSdkVersion:'(\d+)'/m),
    permissions: [...new Set(permissions)],
  };
}

const VT = "https://www.virustotal.com/api/v3";

// web/scripts/publish-app.mjs が、CD の検査結果を使うときにも呼ぶ
// VirusTotal にファイルを送れる上限。32MB までは /files に直接、超えたら /files/upload_url で取った専用の URL に送る
// （どちらも無料の API キーで使える。専用の URL は 650MB まで）
export const VT_DIRECT_LIMIT = 32 * 1024 * 1024;
export const VT_MAX_UPLOAD = 650 * 1024 * 1024;

/**
 * APK を VirusTotal で調べる。既に登録されていればその結果、無ければアップロードして解析を待つ。
 * deps はテスト用（fetch・待ち・ファイルの読み込みを差し替える）
 */
export async function virusTotal(hash, file, size, apiKey, deps = {}) {
  const { fetchFn = fetch, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), read = readFile } = deps;
  if (!apiKey) return { status: "skipped" };
  const headers = { "x-apikey": apiKey };
  const permalink = `https://www.virustotal.com/gui/file/${hash}`;

  const summarize = (stats) => {
    const malicious = stats?.malicious ?? 0;
    const suspicious = stats?.suspicious ?? 0;
    // 1〜2件の誤検知で止めないよう、悪意ありが3件以上のときだけ「検出」とする(運営が詳細で最終判断)
    return { status: malicious >= 3 ? "flagged" : "clean", malicious, suspicious, permalink };
  };

  let res = await fetchFn(`${VT}/files/${hash}`, { headers, signal: AbortSignal.timeout(30_000) });
  if (res.ok) return summarize((await res.json()).data.attributes.last_analysis_stats);
  if (res.status !== 404) return { status: "skipped", reason: `照会に失敗(${res.status})` };

  // 未知のファイル: アップロードして解析を待つ
  if (size > VT_MAX_UPLOAD) return { status: "skipped", reason: "650MB を超えるため送れない" };
  let uploadUrl = `${VT}/files`;
  if (size > VT_DIRECT_LIMIT) {
    const u = await fetchFn(`${VT}/files/upload_url`, { headers, signal: AbortSignal.timeout(30_000) });
    if (!u.ok) return { status: "skipped", reason: `大きいファイル用の URL を取れない(${u.status})` };
    uploadUrl = (await u.json()).data;
  }
  const form = new FormData();
  form.append("file", new Blob([await read(file)]), "app.apk");
  // 大きいファイルは送るのに時間がかかる（上りの細い回線も考えて、1MB あたり 10 秒・最低 60 秒）
  const uploadTimeout = Math.max(60_000, Math.ceil(size / (1024 * 1024)) * 10_000);
  res = await fetchFn(uploadUrl, { method: "POST", headers, body: form, signal: AbortSignal.timeout(uploadTimeout) });
  if (!res.ok) return { status: "skipped", reason: `アップロードに失敗(${res.status})` };
  const analysisId = (await res.json()).data.id;

  // 大きいファイルほど解析に時間がかかるので、32MB を超えたら長めに待つ（15 秒おき、3 分 / 8 分）
  const tries = size > VT_DIRECT_LIMIT ? 32 : 12;
  for (let i = 0; i < tries; i++) {
    await sleep(15_000);
    const a = await fetchFn(`${VT}/analyses/${analysisId}`, { headers, signal: AbortSignal.timeout(30_000) });
    if (!a.ok) continue;
    const attrs = (await a.json()).data.attributes;
    if (attrs.status === "completed") return summarize(attrs.stats);
  }
  return { status: "pending", permalink };
}

// web/scripts/publish-app.mjs からも直接呼べるよう export する(GitHub Actions からの利用が main())
export async function inspect(file) {
  const size = statSync(file).size;
  const hash = await sha256(file);

  // -v を付けないと成功時に "Verifies" が出力されない。Windows の .bat は shell 経由でないと起動できない
  const signer = await run(findBuildTool("apksigner"), ["verify", "-v", "--print-certs", file], {
    maxBuffer: 10 * 1024 * 1024,
    shell: isWin,
  }).catch((e) => ({ stdout: e.stdout ?? "", stderr: e.stderr ?? String(e), failed: true }));
  const { verified, certs } = parseApksigner(signer.stdout);
  if (signer.failed || !verified) {
    return { error: `APK の署名を検証できませんでした: ${(signer.stderr || signer.stdout).trim().slice(0, 300)}` };
  }

  const aapt2 = findBuildTool("aapt2");
  const badging = await run(aapt2, ["dump", "badging", file], { maxBuffer: 20 * 1024 * 1024 }).catch(() => null);
  const info = badging && parseBadging(badging.stdout);
  if (!info) return { error: "AndroidManifest を読み取れませんでした" };

  const vt = await virusTotal(hash, file, size, process.env.VT_API_KEY).catch(() => ({ status: "skipped" }));

  // 審査に使う事実(権限・コード・同梱ファイル)。dexdump が無い環境では、その部分は「解析できなかった」として記録する
  let dexdump = null;
  try {
    dexdump = findBuildTool("dexdump");
  } catch {
    // 無ければ null のまま(facts.incomplete に理由が残り、自動承認されない)
  }
  const facts = await collectFacts(file, { aapt2, dexdump }).catch((e) =>
    emptyFacts(`事実の収集に失敗しました: ${e instanceof Error ? e.message.slice(0, 200) : e}`),
  );

  return {
    ...info,
    apkSize: size,
    sha256: hash,
    signingCertSha256: certs[0],
    signerCount: certs.length,
    virusTotal: vt,
    signature: parseSignatureFacts(signer.stdout),
    facts,
  };
}

async function main() {
  const releaseId = need("RELEASE_ID");
  const { downloadUrl, callbackUrl: callback } = validateScanUrls(need("DOWNLOAD_URL"), need("CALLBACK_URL"), releaseId);
  const secret = need("SCAN_WEBHOOK_SECRET");

  const dir = await mkdtemp(join(tmpdir(), "apk-scan-"));
  let result;
  try {
    const file = join(dir, "app.apk");
    await download(downloadUrl, file);
    result = await inspect(file);
  } catch (e) {
    result = { error: e instanceof Error ? e.message : String(e) };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }

  const body = JSON.stringify(result);
  const signature = createHmac("sha256", secret).update(body).digest("hex");
  const res = await fetch(callback, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-signature": signature },
    body,
    signal: AbortSignal.timeout(CALLBACK_TIMEOUT_MS),
    redirect: "error",
  });
  console.log(`release ${releaseId}: ${res.status} ${await res.text()}`);
  if (!res.ok) process.exit(1);
}

// テストから import できるよう、直接実行されたときだけ main を走らせる
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
