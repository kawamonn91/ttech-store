import { jsonObjectFrom } from "kysely/helpers/postgres";
import { withDb, isUniqueViolation, sql, withJsonb } from "./db";
import { env } from "./env";
import { sendAdminMail, sendMailTo, type MailMessage } from "./mail";
import { developerReleaseMail, releaseAutoPublishedMail, releaseNeedsReviewMail, type ReleaseReviewInfo } from "./notify";
import { describeFindings } from "./policy";
import { decideRelease, rejectedColumns, type ReleaseDecision, type ReviewMode, type ScanResult } from "./scan";

export type ReviewResult =
  | { kind: "not_found" }
  /** すでに公開・承認済みなど、検査結果で書き換えてはいけない状態 */
  | { kind: "conflict" }
  | { kind: "ok"; status: ReleaseDecision["status"]; reason: string | null; autoApproved: boolean; decision: string | null };

interface DeveloperRow {
  name: string;
  contact_email: string;
  review_mode: ReviewMode | null;
  status: string;
}

interface AppRow {
  id: string;
  name: string;
  status: string;
  package_name: string;
  signing_cert_sha256: string | null;
  developer: DeveloperRow | null;
  developer_profile?: { banned_at: string | null } | null;
}

/** 通知は本来の処理(審査結果の反映)を止めない。送れなかったら記録だけ残す */
async function bestEffort(label: string, send: () => Promise<void>): Promise<void> {
  try {
    await send();
  } catch (e) {
    console.warn(`${label}の通知を送れませんでした:`, e instanceof Error ? e.message : e);
  }
}

/**
 * 検査ワークフローから届いた結果を反映する。
 *   - 開発者の審査方式(review_mode)が auto で、APKの自動審査を通れば、そのまま公開する(自動承認)
 *   - 疑いがあれば「承認待ち」にして、運営に理由つきでメールする
 *   - 明らかに不正なものは却下する
 * 運営自身の開発者(manual)・停止された開発者/アプリは、常に運営の承認待ちにする。
 * DB の更新は1つのトランザクションで行い、通知は確定した後に送る。
 */
export async function reviewScannedRelease(releaseId: string, result: ScanResult): Promise<ReviewResult> {
  const outcome = await withDb(async (trx) => {
    const release = await trx
      .selectFrom("app_releases")
      .select((eb) => [
        "app_releases.id",
        "app_releases.status",
        "app_releases.app_id",
        jsonObjectFrom(
          eb
            .selectFrom("apps")
            .select((eb2) => [
              "apps.id",
              "apps.name",
              "apps.status",
              "apps.package_name",
              "apps.signing_cert_sha256",
              jsonObjectFrom(
                eb2
                  .selectFrom("developers")
                  .select(["developers.name", "developers.contact_email", "developers.review_mode", "developers.status"])
                  .whereRef("developers.user_id", "=", "apps.developer_id"),
              ).as("developer"),
              jsonObjectFrom(
                eb2
                  .selectFrom("profiles")
                  .select(["profiles.banned_at"])
                  .whereRef("profiles.id", "=", "apps.developer_id"),
              ).as("developer_profile"),
            ])
            .whereRef("apps.id", "=", "app_releases.app_id"),
        ).as("app"),
      ])
      .where("app_releases.id", "=", releaseId)
      .executeTakeFirst();
    if (!release) return { kind: "not_found" } as const;
    // 公開済み・承認済みのリリースは検査結果で書き換えさせない
    if (!["uploaded", "scanned", "rejected"].includes(release.status)) return { kind: "conflict" } as const;

    const app = (release.app ?? null) as AppRow | null;
    if (!app) return { kind: "not_found" } as const;
    const developer = app.developer ?? null;

    // 自動で公開してよいのは、審査方式が auto の、承認済みかつ BAN されていない開発者の、停止されていないアプリだけ
    const banned = Boolean(app.developer_profile?.banned_at);
    const mode: ReviewMode = !banned && developer?.review_mode === "auto" && developer.status === "approved" && app.status !== "suspended" ? "auto" : "manual";

    const latest = await trx
      .selectFrom("app_releases")
      .select("version_code")
      .where("app_id", "=", release.app_id)
      .where("status", "in", ["published", "approved"])
      .orderBy("version_code", "desc")
      .limit(1)
      .executeTakeFirst();
    const latestCode = latest?.version_code ?? null;

    let decision = decideRelease(result, app, mode, { latestPublishedVersionCode: latestCode });
    // 一意制約の違反で失敗しても、同じトランザクションで却下として書き直せるよう、セーブポイントを置く
    await sql`savepoint review_update`.execute(trx);
    try {
      await trx.updateTable("app_releases").set(withJsonb({ ...decision.columns, status: decision.status })).where("id", "=", releaseId).execute();
    } catch (error) {
      // 同じ versionCode のリリースがすでにある(unique 制約)。開発者に分かる理由で却下する
      if (!isUniqueViolation(error as { code?: string; message: string })) throw error;
      await sql`rollback to savepoint review_update`.execute(trx);
      const reason = `同じバージョンコード(${result.versionCode})のリリースがすでにあります。versionCode を上げてビルドし直してください`;
      decision = { status: "rejected", reason, columns: rejectedColumns(result, reason), verdict: decision.verdict, autoApproved: false };
      await trx.updateTable("app_releases").set(withJsonb({ ...decision.columns, status: "rejected" as const })).where("id", "=", releaseId).execute();
    }

    // 公開したリリースのアプリは、まだ非公開なら合わせて公開する(初めてのリリースを自動公開したとき)
    if (decision.status === "published" && app.status !== "published") {
      await trx.updateTable("apps").set({ status: "published" as const }).where("id", "=", release.app_id).execute();
    }
    return { kind: "ok", app, developer, decision, mode } as const;
  });
  if (outcome.kind !== "ok") return outcome;

  const { app, developer, decision, mode } = outcome;
  await notifyResult({ app, developer, result, decision, mode });

  return {
    kind: "ok",
    status: decision.status,
    reason: decision.reason ?? null,
    autoApproved: decision.autoApproved,
    decision: decision.verdict?.decision ?? null,
  };
}

async function notifyResult(input: { app: AppRow; developer: DeveloperRow | null; result: ScanResult; decision: ReleaseDecision; mode: ReviewMode }) {
  const { app, developer, result, decision, mode } = input;
  // 運営自身のアプリ(manual)は、運営がアップロードした本人なので、通知しない
  if (mode !== "auto") return;

  const info: ReleaseReviewInfo = {
    appId: app.id,
    appName: app.name,
    packageName: app.package_name,
    versionName: result.versionName ?? null,
    versionCode: result.versionCode ?? null,
    developerName: developer?.name ?? "(不明)",
    decision: decision.status === "published" ? "auto_approve" : decision.status === "rejected" ? "reject" : "needs_review",
    reasons: decision.verdict ? describeFindings(decision.verdict) : decision.reason ? [decision.reason] : [],
    siteUrl: env.siteUrl(),
  };

  // 運営へ: 自動で公開した(事後の確認用)/ 疑いがあって承認待ち。却下は、開発者に伝えれば足りる
  const admin: MailMessage | null =
    decision.status === "published" ? releaseAutoPublishedMail(info) : decision.status === "scanned" ? releaseNeedsReviewMail(info) : null;
  if (admin) await bestEffort("運営へ", () => sendAdminMail(admin));

  // 開発者へ。差出人のドメインが未認証のうちは、自分以外のアドレスには送れないことがあるので、失敗しても構わない
  if (developer?.contact_email) {
    const message = developerReleaseMail(info);
    await bestEffort("開発者へ", () => sendMailTo(developer.contact_email, message));
  }
}
