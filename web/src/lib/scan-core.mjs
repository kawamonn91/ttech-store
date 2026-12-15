/** @typedef {{ status: "scanned" | "rejected"; reason?: string; columns: Record<string, unknown> }} ScanDecision */

/** 却下したときに app_releases に書く列。理由は管理画面に出せるよう scan_result.error に残す */
export function rejectedColumns(result, reason) {
  return { scan_result: { ...result, error: reason } };
}

/**
 * 検査結果を見て、リリースを「承認待ち(scanned)」にするか「却下(rejected)」にするか決める。
 * 署名鍵の固定チェックは DB トリガー(承認時)でも行うが、ここでも早めに弾いて理由を残す。
 */
export function decideScan(result, app) {
  const reject = (reason) => ({ status: "rejected", reason, columns: rejectedColumns(result, reason) });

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
  if (result.virusTotal?.status === "flagged") {
    return reject("ウイルススキャンで検出されました");
  }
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
