// node --test workers/scan/inspect.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { parseApksigner, parseBadging, parseSignatureFacts, virusTotal, VT_DIRECT_LIMIT, VT_MAX_UPLOAD } from "./inspect.mjs";

test("apksigner の出力から検証結果と証明書ハッシュを取り出す", () => {
  const out = [
    "Verifies",
    "Verified using v1 scheme (JAR signing): false",
    "Verified using v2 scheme (APK Signature Scheme v2): true",
    "Number of signers: 1",
    "Signer #1 certificate DN: CN=T-tech",
    "Signer #1 certificate SHA-256 digest: " + "AB".repeat(32),
    "Signer #1 certificate SHA-1 digest: " + "cd".repeat(20),
  ].join("\n");
  const r = parseApksigner(out);
  assert.equal(r.verified, true);
  assert.deepEqual(r.certs, ["ab".repeat(32)]);
});

test("apksigner -v の実出力(V2 Signer: 形式・複数スキームで同じ証明書)を扱える", () => {
  const cert = "8eddbffad3dd49dd45fa1d17366be38f5b9098387ec1f41da00b754866369da8";
  const out = [
    "",
    "Verifies",
    "Verified using v2 scheme (APK Signature Scheme v2): true",
    "Number of signers: 1",
    "V1 Signer: certificate SHA-256 digest: " + cert,
    "V2 Signer: certificate DN: C=US, O=Android, CN=Android Debug",
    "V2 Signer: certificate SHA-256 digest: " + cert,
    "V2 Signer: public key SHA-256 digest: " + "40".repeat(32),
  ].join("\n");
  const r = parseApksigner(out);
  assert.equal(r.verified, true);
  assert.deepEqual(r.certs, [cert]); // 重複は1つにまとめる。public key の行は拾わない
});

test("署名が検証できない出力は verified=false", () => {
  assert.equal(parseApksigner("DOES NOT VERIFY\nERROR: JAR_SIG_NO_SIGNATURES").verified, false);
});

test("parseSignatureFacts は v3 と v3.1 を区別し v3x1 に誤一致しない", () => {
  const v31 = parseSignatureFacts("Verified using v3.1 scheme: true\ncertificate DN: CN=T-tech");
  assert.equal(v31.v3, true);
  assert.equal(v31.subject, "CN=T-tech");

  const v3x1 = parseSignatureFacts("Verified using v3x1 scheme: true");
  assert.equal(v3x1.v3, false);
});

test("aapt2 badging から package・version・SDK・権限を取り出す", () => {
  const out = [
    "package: name='jp.yomumemo.app' versionCode='12' versionName='1.2.0' platformBuildVersionName='16'",
    "minSdkVersion:'26'",
    "targetSdkVersion:'36'",
    "uses-permission: name='android.permission.INTERNET'",
    "uses-permission: name='android.permission.CAMERA'",
    "uses-permission-sdk-23: name='android.permission.CAMERA'",
  ].join("\n");
  assert.deepEqual(parseBadging(out), {
    packageName: "jp.yomumemo.app",
    versionCode: 12,
    versionName: "1.2.0",
    minSdk: 26,
    targetSdk: 36,
    permissions: ["android.permission.INTERNET", "android.permission.CAMERA"],
  });
});

test("package 行が無ければ null", () => {
  assert.equal(parseBadging("nothing"), null);
});

test("署名の情報: 署名方式(v1/v2/v3)と、証明書の持ち主(デバッグ鍵かどうか)を取り出す", async () => {
  const { parseSignatureFacts } = await import("./inspect.mjs");
  const out = [
    "Verifies",
    "Verified using v1 scheme (JAR signing): false",
    "Verified using v2 scheme (APK Signature Scheme v2): true",
    "Verified using v3 scheme (APK Signature Scheme v3): true",
    "Verified using v3.1 scheme (APK Signature Scheme v3.1): false",
    "Number of signers: 1",
    "Signer #1 certificate DN: CN=T-tech Run Tracker, OU=T-tech, O=T-tech, C=JP",
  ].join("\n");
  assert.deepEqual(parseSignatureFacts(out), { v1: false, v2: true, v3: true, subject: "CN=T-tech Run Tracker, OU=T-tech, O=T-tech, C=JP" });

  const debug = parseSignatureFacts("Verifies\nVerified using v1 scheme (JAR signing): true\nV1 Signer: certificate DN: C=US, O=Android, CN=Android Debug\n");
  assert.equal(debug.v1, true);
  assert.equal(debug.v2, false);
  assert.match(debug.subject, /CN=Android Debug/);
});

test("validateScanUrls は許可されたオリジン・パスのみ通し、SSRF や任意の callback 先を拒否する", async () => {
  const { validateScanUrls } = await import("./inspect.mjs");
  const id = "11111111-2222-3333-4444-555555555555";
  const goodDl = "https://example.r2.cloudflarestorage.com/bucket/apk/a/b.apk?X-Amz-Signature=abc";
  const goodCb = `https://store.kawamonn.com/api/internal/releases/${id}/scan`;

  assert.equal(validateScanUrls(goodDl, goodCb, id).callbackUrl, goodCb);
  assert.throws(() => validateScanUrls("http://169.254.169.254/latest/meta-data", goodCb, id), /https/);
  assert.throws(() => validateScanUrls("https://127.0.0.1/secret", goodCb, id), /ローカルまたはプライベート/);
  assert.throws(() => validateScanUrls(goodDl, `https://evil.example/api/internal/releases/${id}/scan`, id), /許可リスト/);
  assert.throws(() => validateScanUrls(goodDl, "https://store.kawamonn.com/api/internal/releases/other/scan", id), /パスが不正/);
});

// ---- VirusTotal（通信は差し替える）

function fakeVt(routes) {
  const calls = [];
  const fetchFn = async (url, init = {}) => {
    calls.push({ url, method: init.method ?? "GET" });
    const r = routes(url, init);
    return { ok: r.status >= 200 && r.status < 300, status: r.status, json: async () => r.body };
  };
  return { fetchFn, calls, sleep: async () => {}, read: async () => new Uint8Array([1, 2, 3]) };
}

const done = { data: { attributes: { status: "completed", stats: { malicious: 0, suspicious: 0 } } } };

test("VirusTotal: 登録済みのファイルは照会だけ", async () => {
  const vt = fakeVt(() => ({ status: 200, body: { data: { attributes: { last_analysis_stats: { malicious: 3 } } } } }));
  const r = await virusTotal("h", "f", 10, "key", vt);
  assert.equal(r.status, "flagged");
  assert.equal(vt.calls.length, 1);
});

test("VirusTotal: 32MB までは /files に直接送る", async () => {
  const vt = fakeVt((url) => (url.endsWith("/files/h") ? { status: 404 } : url.endsWith("/files") ? { status: 200, body: { data: { id: "a1" } } } : { status: 200, body: done }));
  const r = await virusTotal("h", "f", VT_DIRECT_LIMIT, "key", vt);
  assert.equal(r.status, "clean");
  assert.ok(!vt.calls.some((c) => c.url.includes("upload_url")));
});

test("VirusTotal: 32MB を超えたら専用の URL を取って送る（以前は skipped だった）", async () => {
  const vt = fakeVt((url) => {
    if (url.endsWith("/files/h")) return { status: 404 };
    if (url.endsWith("/files/upload_url")) return { status: 200, body: { data: "https://upload.example/big" } };
    if (url === "https://upload.example/big") return { status: 200, body: { data: { id: "a2" } } };
    return { status: 200, body: done };
  });
  const r = await virusTotal("h", "f", 44 * 1024 * 1024, "key", vt);
  assert.equal(r.status, "clean");
  assert.deepEqual(vt.calls.filter((c) => c.method === "POST").map((c) => c.url), ["https://upload.example/big"]);
});

test("VirusTotal: 650MB を超えるもの・鍵が無いときは skipped", async () => {
  const vt = fakeVt(() => ({ status: 404 }));
  assert.equal((await virusTotal("h", "f", VT_MAX_UPLOAD + 1, "key", vt)).status, "skipped");
  assert.equal((await virusTotal("h", "f", 10, "", vt)).status, "skipped");
});

