import { jsonObjectFrom } from "kysely/helpers/postgres";
import { withDb, displayNames } from "./db";
import { MailNotConfiguredError, sendAdminMail, sendMailTo, type MailMessage } from "./mail";
import { stripControlChars } from "./text";

/** 運営に知らせる出来事の種類(フェーズ5 までは DB の private.trg_notify_* からも届く) */
export const NOTIFY_KINDS = ["diary_report", "review_report", "developer_application"] as const;
export type NotifyKind = (typeof NOTIFY_KINDS)[number];

const DIARY_REASON: Record<string, string> = {
  spam: "スパム・宣伝",
  harassment: "嫌がらせ・暴言",
  inappropriate: "不適切な内容",
  privacy: "プライバシーの侵害",
  other: "その他",
};

const MAX_TEXT = 500;

/** 利用者が書いた文字列をメールに載せるための整形(長さを切り、制御文字を除く) */
export function clip(value: unknown, max = MAX_TEXT): string {
  const cleaned = stripControlChars(typeof value === "string" ? value : "");
  return cleaned.length > max ? `${cleaned.slice(0, max)}…` : cleaned;
}

/** 本文は1行ずつ並べて組み立てる("" は空行) */
const lines = (...rows: string[]) => rows.join("\n");

export interface DiaryReportInfo {
  id: string;
  reason: string;
  detail: string | null;
  entryBody: string | null;
  reporterName: string;
  reportedName: string;
  createdAt: string;
}

export interface ReviewReportInfo {
  id: number | string;
  reason: string;
  reviewBody: string;
  rating: number | null;
  appName: string;
  authorName: string;
  reporterName: string;
  createdAt: string;
}

export interface DeveloperApplicationInfo {
  userId: string;
  name: string;
  contactEmail: string;
  website: string | null;
  createdAt: string;
}

/** 運営宛のメールの末尾 */
const ADMIN_FOOTER = "(このメールは T-tech Store から自動で送られています。対応は管理アプリで行えます)";
/** 開発者宛のメールの末尾 */
const DEVELOPER_FOOTER = "(このメールは T-tech Store から自動で送られています)";

export function diaryReportMail(r: DiaryReportInfo): MailMessage {
  const reason = DIARY_REASON[r.reason] ?? r.reason;
  return {
    subject: `[ひとこと日記] 投稿が報告されました(${reason})`,
    text: lines(
      "ひとこと日記の投稿が報告されました。",
      "",
      `理由: ${reason}`,
      `詳細: ${clip(r.detail) || "(なし)"}`,
      `報告した人: ${clip(r.reporterName, 80)}`,
      `報告された人: ${clip(r.reportedName, 80)}`,
      `報告日時: ${r.createdAt}`,
      "",
      "--- 報告された投稿(報告時点の控え) ---",
      clip(r.entryBody) || "(本文なし)",
      "---",
      "",
      ADMIN_FOOTER,
    ),
  };
}

export function reviewReportMail(r: ReviewReportInfo): MailMessage {
  return {
    subject: `[T-tech Store] レビューが通報されました(${clip(r.appName, 40)})`,
    text: lines(
      "アプリのレビューが通報されました。",
      "",
      `アプリ: ${clip(r.appName, 80)}`,
      `通報の理由: ${clip(r.reason)}`,
      `通報した人: ${clip(r.reporterName, 80)}`,
      `レビューの投稿者: ${clip(r.authorName, 80)}`,
      `評価: ${r.rating ?? "-"}`,
      `通報日時: ${r.createdAt}`,
      "",
      "--- レビュー本文 ---",
      clip(r.reviewBody) || "(本文なし)",
      "---",
      "",
      ADMIN_FOOTER,
    ),
  };
}

export function developerApplicationMail(d: DeveloperApplicationInfo): MailMessage {
  return {
    subject: `[T-tech Store] 開発者の申請が届きました(${clip(d.name, 40)})`,
    text: lines(
      "開発者登録の申請が届きました。承認するかどうかを確認してください。",
      "",
      `名前: ${clip(d.name, 80)}`,
      `連絡先メール: ${clip(d.contactEmail, 120)}`,
      `Webサイト: ${clip(d.website, 200) || "(なし)"}`,
      `申請日時: ${d.createdAt}`,
      "",
      ADMIN_FOOTER,
    ),
  };
}

export interface DeveloperRegistrationInfo {
  name: string;
  contactEmail: string;
  website: string | null;
}

/** 運営宛: 開発者が登録した(承認は不要で、すぐに使える。参考のお知らせ) */
export function developerRegisteredMail(d: DeveloperRegistrationInfo): MailMessage {
  return {
    subject: `[T-tech Store] 新しい開発者が登録しました(${clip(d.name, 40)})`,
    text: lines(
      "開発者として新しく登録がありました。承認は不要で、すぐに利用できます。",
      "",
      `開発者名: ${clip(d.name, 80)}`,
      `連絡先: ${clip(d.contactEmail, 200)}`,
      `ウェブサイト: ${clip(d.website, 200) || "(なし)"}`,
      "",
      "問題があれば、管理コンソールから停止できます。",
      "",
      DEVELOPER_FOOTER,
    ),
  };
}

/** 通知された出来事の内容をDBから読み、メールの文面にする。対象が無ければ null */
export async function loadNotification(kind: NotifyKind, id: string): Promise<MailMessage | null> {
  return withDb(async (trx) => {
    if (kind === "diary_report") {
      const data = await trx
        .selectFrom("diary_reports")
        .select(["id", "reason", "detail", "entry_body", "reporter_id", "reported_user_id", "created_at"])
        .where("id", "=", id)
        .executeTakeFirst();
      if (!data) return null;
      const names = await displayNames(trx, [data.reporter_id, data.reported_user_id]);
      return diaryReportMail({
        id: data.id,
        reason: data.reason,
        detail: data.detail,
        entryBody: data.entry_body,
        reporterName: names.get(data.reporter_id) ?? "(不明)",
        reportedName: (data.reported_user_id && names.get(data.reported_user_id)) || "(不明)",
        createdAt: data.created_at,
      });
    }

    if (kind === "review_report") {
      const data = await trx
        .selectFrom("review_reports")
        .select((eb) => [
          "review_reports.id",
          "review_reports.reason",
          "review_reports.reporter_id",
          "review_reports.created_at",
          jsonObjectFrom(
            eb
              .selectFrom("reviews")
              .select((eb2) => [
                "reviews.body",
                "reviews.rating",
                "reviews.user_id",
                jsonObjectFrom(eb2.selectFrom("apps").select("apps.name").whereRef("apps.id", "=", "reviews.app_id")).as("app"),
              ])
              .whereRef("reviews.id", "=", "review_reports.review_id"),
          ).as("review"),
        ])
        .where("review_reports.id", "=", id as unknown as number) // 数字の文字列のまま渡し、DB に変換させる(これまでと同じ)
        .executeTakeFirst();
      if (!data) return null;
      const review = data.review;
      const app = review?.app ?? null;
      const names = await displayNames(trx, [data.reporter_id, review?.user_id]);
      return reviewReportMail({
        id: data.id,
        reason: data.reason,
        reviewBody: review?.body ?? "",
        rating: review?.rating ?? null,
        appName: app?.name ?? "(不明なアプリ)",
        authorName: (review?.user_id && names.get(review.user_id)) || "(不明)",
        reporterName: names.get(data.reporter_id) ?? "(不明)",
        createdAt: data.created_at,
      });
    }

    const data = await trx
      .selectFrom("developers")
      .select(["user_id", "name", "contact_email", "website", "created_at"])
      .where("user_id", "=", id)
      .executeTakeFirst();
    if (!data) return null;
    return developerApplicationMail({
      userId: data.user_id,
      name: data.name,
      contactEmail: data.contact_email,
      website: data.website,
      createdAt: data.created_at,
    });
  });
}

// ---------------------------------------------------------------- APKの自動審査の結果

export interface ReleaseReviewInfo {
  appId: string;
  appName: string;
  packageName: string;
  versionName: string | null;
  versionCode: number | null;
  developerName: string;
  /** 自動審査の判定。運営に知らせる必要があるのは要確認(needs_review)と自動公開(auto_approve) */
  decision: "auto_approve" | "needs_review" | "reject";
  /** 一行ずつの理由(policy.ts の describeFindings) */
  reasons: string[];
  siteUrl: string;
}

const versionLabel = (r: ReleaseReviewInfo) => `${clip(r.versionName ?? "?", 40)} (versionCode ${r.versionCode ?? "?"})`;
const reasonLines = (r: ReleaseReviewInfo) => r.reasons.map((x) => clip(x, 300)).join("\n");

/** 運営宛: 自動審査で疑いが見つかったので、内容を確認して承認するかを決めてほしい */
export function releaseNeedsReviewMail(r: ReleaseReviewInfo): MailMessage {
  return {
    subject: `[T-tech Store] 承認待ちのアプリがあります(${clip(r.appName, 40)})`,
    text: lines(
      "開発者がアップロードしたアプリに、自動審査で確認が必要な点が見つかりました。公開はまだされていません。",
      "",
      `アプリ: ${clip(r.appName, 80)}(${clip(r.packageName, 120)})`,
      `バージョン: ${versionLabel(r)}`,
      `開発者: ${clip(r.developerName, 80)}`,
      "",
      "--- 確認が必要な点 ---",
      reasonLines(r) || "(理由なし)",
      "---",
      "",
      "内容を見て、公開・却下を決めてください:",
      `${r.siteUrl}/admin/apps/${r.appId}`,
      "",
      ADMIN_FOOTER,
    ),
  };
}

/** 運営宛: 自動審査を通ったので、運営の承認なしに公開した(事後の確認用) */
export function releaseAutoPublishedMail(r: ReleaseReviewInfo): MailMessage {
  return {
    subject: `[T-tech Store] アプリが自動審査を通って公開されました(${clip(r.appName, 40)})`,
    text: lines(
      "開発者のアプリが、自動審査(通信機能・端末データの破壊の可能性がないことの確認)を通り、自動で公開されました。",
      "",
      `アプリ: ${clip(r.appName, 80)}(${clip(r.packageName, 120)})`,
      `バージョン: ${versionLabel(r)}`,
      `開発者: ${clip(r.developerName, 80)}`,
      "",
      "問題があれば、管理コンソールから公開を停止できます:",
      `${r.siteUrl}/admin/apps/${r.appId}`,
      "",
      ADMIN_FOOTER,
    ),
  };
}

/** 開発者宛: 審査の結果のお知らせ */
export function developerReleaseMail(r: ReleaseReviewInfo): MailMessage {
  const label = `${clip(r.appName, 40)} ${versionLabel(r)}`;
  const portal = `${r.siteUrl}/developer/apps/${r.appId}`;
  if (r.decision === "auto_approve") {
    return {
      subject: `[T-tech Store] ${label} を公開しました`,
      text: lines(`アップロードしていただいた ${label} が自動審査を通り、公開されました。`, "", portal, "", DEVELOPER_FOOTER),
    };
  }
  if (r.decision === "needs_review") {
    return {
      subject: `[T-tech Store] ${label} は運営が確認します`,
      text: lines(
        `アップロードしていただいた ${label} に、自動審査で確認が必要な点が見つかりました。運営が内容を確認するまで、公開されません。`,
        "",
        "--- 確認が必要な点 ---",
        reasonLines(r),
        "---",
        "",
        "これらの要素が不要なら、外してビルドし直したAPKをアップロードすると、自動で公開されます。",
        portal,
        "",
        DEVELOPER_FOOTER,
      ),
    };
  }
  return {
    subject: `[T-tech Store] ${label} を公開できませんでした`,
    text: lines(
      `アップロードしていただいた ${label} は、次の理由で公開できませんでした。`,
      "",
      reasonLines(r),
      "",
      "直したAPKを、同じ versionCode でもう一度アップロードできます。",
      portal,
      "",
      DEVELOPER_FOOTER,
    ),
  };
}

/** 開発者宛: 運営による手動承認・却下のお知らせ */
export function developerManualReleaseMail(r: {
  appId: string;
  appName: string;
  packageName: string;
  versionName: string | null;
  versionCode: number | null;
  action: "publish" | "reject";
  siteUrl: string;
}): MailMessage {
  const version = `${clip(r.versionName ?? "?", 40)} (versionCode ${r.versionCode ?? "?"})`;
  const label = `${clip(r.appName, 40)} ${version}`;
  const portal = `${r.siteUrl}/developer/apps/${r.appId}`;
  if (r.action === "publish") {
    return {
      subject: `[T-tech Store] ${label} を公開しました`,
      text: lines(
        `申請していただいた ${label} (${clip(r.packageName, 120)}) が運営の確認を通過し、公開されました。`,
        "",
        portal,
        "",
        DEVELOPER_FOOTER,
      ),
    };
  }
  return {
    subject: `[T-tech Store] ${label} は公開を見送りました`,
    text: lines(
      `申請していただいた ${label} (${clip(r.packageName, 120)}) は、運営の確認の結果、今回は公開を見送りました。`,
      "",
      "内容を修正のうえ、新しいバージョンをアップロードしてください。",
      portal,
      "",
      DEVELOPER_FOOTER,
    ),
  };
}

/** 開発者宛: 手動承認・却下のメールを送る（送信失敗でも呼び出し元の処理は失敗させない） */
export async function notifyDeveloperManualRelease(
  contactEmail: string | null | undefined,
  info: Parameters<typeof developerManualReleaseMail>[0],
): Promise<void> {
  if (!contactEmail) return;
  try {
    await sendMailTo(contactEmail, developerManualReleaseMail(info), fetch, {
      kind: `release.${info.action}`,
      id: info.appId,
    });
  } catch (e) {
    if (e instanceof MailNotConfiguredError) console.warn("開発者への通知を送れません(メールが未設定):", info.appId);
    else console.error("開発者への通知を送れませんでした:", info.appId, e instanceof Error ? e.message : e);
  }
}

/**
 * 運営に通知メールを送る。送れなくても呼び出し元の処理は失敗させない(ログに残すだけ)。
 * これまで DB のトリガー → pg_net → /api/internal/notify で行っていたことを、書き込んだ Web の処理の中で直接行う。
 * 応答を返す前に await すること(PM2 の1つのプロセスで動いていて、応答のあとに処理を続ける仕組みに頼らないため)。
 */
export async function notifyAdmin(kind: NotifyKind, id: string): Promise<void> {
  try {
    const message = await loadNotification(kind, id);
    if (!message) {
      console.warn(`通知の対象が見つかりません: ${kind} ${id}`);
      return;
    }
    await sendAdminMail(message, fetch, { kind, id });
  } catch (e) {
    if (e instanceof MailNotConfiguredError) console.warn("運営への通知を送れません(メールが未設定):", kind, id);
    else console.error("運営への通知を送れませんでした:", kind, id, e instanceof Error ? e.message : e);
  }
}
