// APKをビルドした後、ブラウザの管理コンソールを使わずに
// 「アプリ登録(初回のみ)→ アップロード → 検査 → (--publish時のみ)公開」までを1コマンドで行う。
//
// 使い方:
//   node scripts/publish-app.mjs --apk <path> --name "表示名" [--slug xxx] [--short-desc "..."]
//     [--description "..."] [--category カテゴリのslug] [--notes "リリースノート" | --notes-file <path>] [--publish] [--admin-only]
//     [--inspection <path>]
//
// --inspection: CD(release-app.yml)が Android SDK で検査した結果(JSON)を使い、ここでは検査ツールを動かさない。
//   aapt2 の無い raspi1(ARM)からの自動公開(docs/release.md の「自動公開」)で使う。APK の SHA-256 とサイズが
//   検査結果と一致しないときは却下する。ウイルススキャン(VT_API_KEY があるとき)だけは、ここで行う。
//
// --admin-only: 管理者専用アプリとして登録する(公開カタログ・ストアの一覧・更新確認には出ず、
//   管理者としてログインしたときだけダウンロードできる)。新規登録時に指定する。
//
// パッケージ名はAPK自体(AndroidManifest)から読み取る。既に登録済みのパッケージ名なら
// 新しいバージョンとして追加するだけでよく、--name 等は省略できる。
//
// 検査(署名検証・パッケージ情報・ウイルススキャン)はローカルのAPKに対してその場で行う
// (GitHub Actions は経由しない。CIでの検査は Web からの通常アップロード経路でのみ使う)。
// 判定ロジックは web/src/lib/scan.ts の decideScan と同じ内容をここでも直接実行する
// (TypeScript側から直接importできないための重複。ロジックを変えたら両方直すこと。
//  対応するテストは web/src/lib/scan.test.ts と、このファイル用の scripts/publish-app.test.mjs)。
//
// DB には DATABASE_URL で直接つなぐ(scripts/lib/db.mjs)。APK と画像は R2。
// 本番に公開するとき: Import-Module web\scripts\ops\ops.psm1; Start-DbTunnel を先に実行し、
//   $env:TTECH_ENV_FILE = ".env.prod.local" で実行する(DATABASE_URL はトンネルの 127.0.0.1:54329 を向く)

import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { inspect, sha256, virusTotal } from "../../workers/scan/inspect.mjs";
import { loadEnvLocal, need, parseArgs } from "./lib/cli-env.mjs";
import { R2 } from "./lib/r2.mjs";
import { closeDb, withService } from "./lib/db.mjs";
import { appByPackage, categoryIdBySlug, ensureDeveloper, insertRow, updateRow } from "./lib/store-db.mjs";

/**
 * よくある語だけのセグメントは避け、パッケージ名から「そのアプリらしい」部分をスラッグ案として拾う
 * (Web 側は web/src/lib/app-rules.ts の slugFromPackage。TypeScript を直接 import できないための重複)
 */
function suggestSlug(packageName) {
  const generic = new Set(["app", "android", "mobile", "client", "www", "com", "co", "jp", "org", "net", "io"]);
  const parts = packageName.split(".").filter(Boolean);
  for (let i = parts.length - 1; i >= 0; i--) {
    const seg = parts[i]
      .toLowerCase()
      .replace(/[_\s]+/g, "-")
      .replace(/[^a-z0-9-]/g, "");
    if (seg && !generic.has(seg)) return seg;
  }
  return parts.at(-1)?.toLowerCase() ?? "app";
}

/**
 * CD の検査結果(JSON)を、手元の APK と突き合わせて使う。SHA-256 かサイズが違えば { error } を返す。
 * ウイルススキャンだけは、ここで行う(CD には VirusTotal の鍵を置かないため)
 */
export async function inspectionFromFile(apkPath, jsonPath, { hash = sha256, vt = virusTotal, env = process.env } = {}) {
  const pre = JSON.parse(readFileSync(jsonPath, "utf8"));
  if (pre.error) return { error: pre.error };
  const size = statSync(apkPath).size;
  const actual = await hash(apkPath);
  if (!pre.sha256 || pre.sha256 !== actual || pre.apkSize !== size) {
    return { error: "CD の検査結果が APK と一致しません(SHA-256 またはサイズが違います)" };
  }
  const scanned = await vt(actual, apkPath, size, env.VT_API_KEY).catch(() => ({ status: "skipped" }));
  return { ...pre, virusTotal: scanned };
}

/** web/src/lib/scan.ts の decideScan と同じ判定(ロジックを変えたら両方直すこと) */
export function decideScan(result, app) {
  const reject = (reason) => ({ status: "rejected", reason, columns: { scan_result: { ...result, error: reason } } });

  if (result.error) return reject(result.error);
  if (!result.sha256 || !result.signingCertSha256 || !result.versionCode || !result.packageName) {
    return reject("APKから必要な情報を読み取れませんでした");
  }
  if (result.signerCount !== undefined && result.signerCount !== 1) {
    return reject("署名者が1つでないAPKは対応していません");
  }
  if (result.packageName !== app.package_name) {
    return reject(`パッケージ名がアプリの登録内容と一致しません (${result.packageName} ≠ ${app.package_name})`);
  }
  if (app.signing_cert_sha256 && app.signing_cert_sha256 !== result.signingCertSha256) {
    return reject("署名鍵が既存のアプリと一致しません");
  }
  if (result.virusTotal?.status === "flagged") return reject("ウイルススキャンで検出されました");

  return {
    status: "scanned",
    columns: {
      scan_result: result,
      version_name: result.versionName ?? String(result.versionCode),
      version_code: result.versionCode,
      apk_size: result.apkSize ?? null,
      sha256: result.sha256,
      signing_cert_sha256: result.signingCertSha256,
      min_sdk: result.minSdk ?? null,
      target_sdk: result.targetSdk ?? null,
      permissions: result.permissions,
    },
  };
}

async function main() {
  const envFile = loadEnvLocal();
  console.log(`設定ファイル: ${envFile ?? "(なし)"} / DB: ${new URL(process.env.DATABASE_URL ?? "http://unset").host}`);
  const args = parseArgs(process.argv.slice(2), { booleanFlags: ["publish", "admin-only"] });
  if (!args.apk) throw new Error("--apk <APKファイルのパス> を指定してください");
  const apkPath = path.resolve(args.apk);
  if (!existsSync(apkPath)) throw new Error(`APKが見つかりません: ${apkPath}`);
  if (!apkPath.toLowerCase().endsWith(".apk")) throw new Error("APKファイル(.apk)を指定してください(AABは配布できません)");

  const r2 = new R2(process.env);
  const adminUserId = need(process.env, "ADMIN_USER_ID");
  const notes = args["notes-file"] ? readFileSync(path.resolve(args["notes-file"]), "utf8").trim() : (args.notes ?? "");
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || "https://store.kawamonn.com";

  console.log(`APKを検査しています: ${apkPath}`);
  const result = args.inspection ? await inspectionFromFile(apkPath, path.resolve(args.inspection)) : await inspect(apkPath);
  if (result.error) {
    console.error(`検査エラー: ${result.error}`);
    process.exit(1);
  }
  console.log(`  package=${result.packageName} version=${result.versionName} (${result.versionCode}) size=${(statSync(apkPath).size / 1024 / 1024).toFixed(1)}MB`);

  // アプリの検索/登録
  let app = await withService((c) => appByPackage(c, result.packageName));
  if (!app) {
    if (!args.name) throw new Error(`パッケージ ${result.packageName} は未登録です。新規登録には --name が必要です`);
    const slug = args.slug || suggestSlug(result.packageName);
    app = await withService(async (c) => {
      await ensureDeveloper(c, adminUserId);
      const categoryId = args.category ? await categoryIdBySlug(c, args.category) : undefined;
      return insertRow(c, "apps", {
      slug,
      package_name: result.packageName,
      developer_id: adminUserId,
      name: args.name,
      short_desc: args["short-desc"] ?? "",
      description: args.description ?? "",
      category_id: categoryId ?? null,
      status: "draft",
      // 管理者専用は、最初の登録の時点から公開カタログに出ない状態で作る(後から切り替えると、一瞬公開される)
      ...(args["admin-only"] ? { admin_only: true } : {}),
      });
    });
    console.log(`  新規アプリを登録しました: slug=${app.slug}`);
  } else {
    console.log(`  既存アプリに新バージョンを追加します: slug=${app.slug} (現在の状態: ${app.status})`);
  }

  // リリース作成 + アップロード
  const releaseId = randomUUID();
  const apkKey = `apk/${app.id}/${releaseId}.apk`;
  await withService((c) => insertRow(c, "app_releases", { id: releaseId, app_id: app.id, apk_key: apkKey, release_notes: notes, status: "uploaded" }));
  console.log("  R2へアップロード中…");
  await r2.put(apkKey, readFileSync(apkPath));

  // 検査結果の反映(GitHub Actions を経由せず、その場で判定する)
  const decision = decideScan(result, app);
  await withService((c) => updateRow(c, "app_releases", { id: releaseId }, { ...decision.columns, status: decision.status }));

  if (decision.status === "rejected") {
    console.error(`却下されました: ${decision.reason}`);
    process.exit(1);
  }
  console.log(`検査に合格しました(承認待ち)。ウイルススキャン: ${result.virusTotal?.status ?? "skipped"}`);
  console.log(`  管理コンソール: ${siteUrl}/admin/apps/${app.id}`);

  if (!args.publish) {
    console.log("公開するには --publish を付けて実行してください(このリリースだけ再実行することもできます)。");
    return;
  }

  await withService((c) => updateRow(c, "app_releases", { id: releaseId }, { status: "published", reviewed_by: adminUserId })).catch((e) => {
    throw new Error(`公開に失敗しました(署名鍵の不一致など): ${e.message}`);
  });
  if (app.status !== "published") {
    await withService((c) => updateRow(c, "apps", { id: app.id }, { status: "published" }));
  }
  console.log(`公開しました: ${siteUrl}/apps/${app.slug}`);
}

// テストから import できるよう、直接実行されたときだけ main を走らせる
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main()
    .catch((e) => {
      console.error(e.message || e);
      process.exitCode = 1;
    })
    .finally(closeDb);
}
