import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { decideRelease, decideScan, inspectionFromFile } from "./publish-app.mjs";

// web/src/lib/scan.test.ts と同じケースを、CLI側の実装(publish-app.mjs)に対しても確認する。
// ロジックを変えるときは両方のテストを通すこと。

const SHA = "a".repeat(64);
const CERT = "b".repeat(64);
const app = { package_name: "com.example.app", signing_cert_sha256: null };

const good = (over = {}) => ({
  packageName: "com.example.app",
  versionName: "1.2.0",
  versionCode: 12,
  minSdk: 26,
  targetSdk: 36,
  permissions: ["android.permission.INTERNET"],
  apkSize: 1234,
  sha256: SHA,
  signingCertSha256: CERT,
  signerCount: 1,
  ...over,
});

describe("decideScan (CLI版)", () => {
  it("正常なAPKは承認待ちになる", () => {
    const d = decideScan(good(), app);
    expect(d.status).toBe("scanned");
    expect(d.columns).toMatchObject({ version_code: 12, sha256: SHA, signing_cert_sha256: CERT });
  });

  it("パッケージ名が違えば却下する", () => {
    const d = decideScan(good({ packageName: "com.evil.app" }), app);
    expect(d.status).toBe("rejected");
    expect(d.reason).toContain("パッケージ名");
  });

  it("署名鍵が固定済みの鍵と違えば却下する", () => {
    const d = decideScan(good(), { ...app, signing_cert_sha256: "c".repeat(64) });
    expect(d.status).toBe("rejected");
  });

  it("同じ署名鍵なら承認待ち", () => {
    expect(decideScan(good(), { ...app, signing_cert_sha256: CERT }).status).toBe("scanned");
  });

  it("ウイルススキャンで検出されたら却下する", () => {
    expect(decideScan(good({ virusTotal: { status: "flagged" } }), app).status).toBe("rejected");
  });

  it("検査エラーは却下する", () => {
    expect(decideScan({ error: "boom" }, app).status).toBe("rejected");
  });
});

describe("inspectionFromFile (CD の検査結果を使う自動公開)", () => {
  const setup = (pre) => {
    const dir = mkdtempSync(path.join(tmpdir(), "insp-"));
    const apk = path.join(dir, "a.apk");
    writeFileSync(apk, "x".repeat(1234));
    const json = path.join(dir, "inspection.json");
    writeFileSync(json, JSON.stringify(pre));
    return { apk, json };
  };
  const vtClean = async () => ({ status: "clean", malicious: 0, suspicious: 0 });

  it("SHA-256 とサイズが合えば、検査結果にウイルススキャンを足して返す", async () => {
    const { apk, json } = setup(good({ virusTotal: { status: "skipped" } }));
    const r = await inspectionFromFile(apk, json, { hash: async () => SHA, vt: vtClean, env: {} });
    expect(r.error).toBeUndefined();
    expect(r.virusTotal.status).toBe("clean");
    expect(decideScan(r, app).status).toBe("scanned");
  });

  it("SHA-256 が違えば却下する", async () => {
    const { apk, json } = setup(good());
    const r = await inspectionFromFile(apk, json, { hash: async () => "c".repeat(64), vt: vtClean, env: {} });
    expect(r.error).toMatch(/一致しません/);
    expect(decideScan(r, app).status).toBe("rejected");
  });

  it("サイズが違えば却下する", async () => {
    const { apk, json } = setup(good({ apkSize: 999 }));
    const r = await inspectionFromFile(apk, json, { hash: async () => SHA, vt: vtClean, env: {} });
    expect(r.error).toMatch(/一致しません/);
  });

  it("CD 側の検査エラーはそのまま返す", async () => {
    const { apk, json } = setup({ error: "署名を検証できませんでした" });
    const r = await inspectionFromFile(apk, json, { hash: async () => SHA, vt: vtClean, env: {} });
    expect(r.error).toBe("署名を検証できませんでした");
  });
});

describe("decideRelease (CLI版の自動審査)", () => {
  // 本物のアプリから集めた事実（通信しないアプリ）。web/src/lib/policy.test.ts と同じもの
  const offline = JSON.parse(readFileSync(new URL("../src/lib/testing/fixtures/facts-offline-app.json", import.meta.url), "utf8"));
  const pkg = offline.manifest.package;
  const offlineApp = { package_name: pkg, signing_cert_sha256: null };
  const RELEASE_SIG = { v1: false, v2: true, v3: true, subject: "CN=T-tech App, O=Example, C=JP" };
  const apk = (over = {}) => good({ packageName: pkg, facts: offline, signature: RELEASE_SIG, ...over });

  it("Web からのアップロードと同じ自動審査を行い、結果をリリースに記録する（運営のアプリなので承認待ちのまま）", () => {
    const d = decideRelease(apk(), offlineApp);
    expect(d.status).toBe("scanned");
    expect(d.verdict.decision).toBe("auto_approve");
    expect(d.columns).toMatchObject({ version_code: 12, policy_verdict: "auto_approve", auto_approved: false });
    expect(typeof d.columns.policy_version).toBe("number");
  });

  it("事実が足りないと要確認として記録する（公開は止めない）", () => {
    const d = decideRelease(apk({ facts: null }), offlineApp);
    expect(d.status).toBe("scanned");
    expect(d.columns.policy_verdict).toBe("needs_review");
    expect(d.columns.policy_findings.length).toBeGreaterThan(0);
  });

  it("明らかな不正（デバッグ署名）は却下し、versionCode は記録しない", () => {
    const d = decideRelease(apk({ signature: { ...RELEASE_SIG, subject: "C=US, O=Android, CN=Android Debug" } }), offlineApp);
    expect(d.status).toBe("rejected");
    expect(d.columns.policy_verdict).toBe("reject");
    expect(d.columns.version_code).toBeUndefined();
  });

  it("基本チェックで落ちたものは自動審査まで進まない", () => {
    const d = decideRelease(apk({ packageName: "com.evil.app" }), offlineApp);
    expect(d.status).toBe("rejected");
    expect(d.verdict).toBeNull();
  });
});
