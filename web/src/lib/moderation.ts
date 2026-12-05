import { asService, type Db } from "./db";
import { deleteObject, mediaKey } from "./r2";
import { serviceClient, type AdminUser } from "./supabase";

// 管理者の操作(BAN・投稿の削除・通報の処理・状態の変更)。DB は asService、
// ログインの停止(Auth)と写真の削除(Storage)は、まだ Supabase を使う(フェーズ2・4 で置き換える)。

/** 管理操作の失敗。message は管理者にそのまま見せてよい文言 */
export class ModerationError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

/** Supabase Auth の ban_duration(約100年 = 実質、解除するまで永久) */
const BAN_FOREVER = "876000h";

/** DB の操作が失敗したら、管理者に見せる文言の ModerationError にする */
async function orFail<T>(run: () => Promise<T>, message: string, status = 500): Promise<T> {
  try {
    return await run();
  } catch (e) {
    if (e instanceof ModerationError) throw e;
    throw new ModerationError(`${message}: ${e instanceof Error ? e.message : String(e)}`, status);
  }
}

/** 監査ログに残す。失敗しても、本体の操作は取り消さない(ログだけ欠けるのを許容し、原因は console に残す) */
export async function audit(
  admin: AdminUser,
  action: string,
  targetType: string,
  targetId: string | null,
  detail: Record<string, unknown> = {},
): Promise<void> {
  try {
    await asService((trx) =>
      // jsonb の列は文字列にして渡す(withJsonb と同じ理由)
      trx.insertInto("admin_audit_log").values({ admin_id: admin.id, action, target_type: targetType, target_id: targetId, detail: JSON.stringify(detail) }).execute(),
    );
  } catch (error) {
    console.error("admin_audit_log insert failed", error);
  }
}

/**
 * 利用者をBANする。
 *  1. profiles.banned_at を立てる → RLSにより、今持っているトークンでも読み書きできなくなる(即時)
 *  2. Auth 側も BAN → 新しいログイン・トークン更新ができなくなる
 * 自分自身と、ほかの管理者はBANできない(誤操作で管理者が全員締め出されるのを防ぐ)。
 */
export async function banUser(admin: AdminUser, targetId: string, reason: string): Promise<void> {
  if (targetId === admin.id) throw new ModerationError("自分自身はBANできません", 409);

  const target = await asService((trx) => trx.selectFrom("profiles").select(["id", "role", "banned_at"]).where("id", "=", targetId).executeTakeFirst());
  if (!target) throw new ModerationError("ユーザーが見つかりません", 404);
  if (target.role === "admin") throw new ModerationError("管理者はBANできません", 409);

  await orFail(
    () =>
      asService((trx) =>
        trx.updateTable("profiles").set({ banned_at: new Date().toISOString(), ban_reason: reason || null }).where("id", "=", targetId).execute(),
      ),
    "BANに失敗しました",
  );

  const { error: authError } = await serviceClient().auth.admin.updateUserById(targetId, { ban_duration: BAN_FOREVER });
  if (authError) {
    // 利用者側のRLS制限はすでに効いている。ログイン側の制限だけ失敗したことを伝える
    throw new ModerationError(`データへのアクセスは止めましたが、ログインの停止に失敗しました: ${authError.message}`, 502);
  }
  await audit(admin, "user.ban", "user", targetId, { reason });
}

export async function unbanUser(admin: AdminUser, targetId: string): Promise<void> {
  const target = await asService((trx) => trx.selectFrom("profiles").select(["id", "banned_at"]).where("id", "=", targetId).executeTakeFirst());
  if (!target) throw new ModerationError("ユーザーが見つかりません", 404);

  const { error: authError } = await serviceClient().auth.admin.updateUserById(targetId, { ban_duration: "none" });
  if (authError) throw new ModerationError(`ログインの停止を解除できませんでした: ${authError.message}`, 502);

  await orFail(
    () => asService((trx) => trx.updateTable("profiles").set({ banned_at: null, ban_reason: null }).where("id", "=", targetId).execute()),
    "BAN解除に失敗しました",
  );
  await audit(admin, "user.unban", "user", targetId);
}

/** ひとこと日記の投稿を削除する(添付写真も消す)。削除した本文の一部は監査ログに残す */
export async function deleteDiaryEntry(admin: AdminUser, entryId: string): Promise<void> {
  const entry = await asService((trx) =>
    trx.selectFrom("diary_entries").select(["id", "user_id", "body", "photo_path"]).where("id", "=", entryId).executeTakeFirst(),
  );
  if (!entry) throw new ModerationError("投稿が見つかりません", 404);

  if (entry.photo_path) {
    try {
      await deleteObject(mediaKey("diary-media", entry.photo_path));
    } catch (e) {
      throw new ModerationError(`写真を削除できませんでした: ${e instanceof Error ? e.message : String(e)}`, 502);
    }
    // 移行の途中: Supabase Storage に残っている写真も消す(フェーズ6で消す)
    const { error: storageError } = await serviceClient().storage.from("diary-media").remove([entry.photo_path]);
    if (storageError) throw new ModerationError(`写真を削除できませんでした: ${storageError.message}`, 502);
  }
  await orFail(() => asService((trx) => trx.deleteFrom("diary_entries").where("id", "=", entryId).execute()), "投稿を削除できませんでした");

  await audit(admin, "diary_entry.delete", "diary_entry", entryId, {
    user_id: entry.user_id,
    body: String(entry.body ?? "").slice(0, 200),
    had_photo: Boolean(entry.photo_path),
  });
}

export type ReportKind = "diary" | "review";
export type ReportAction = "dismiss" | "delete_content" | "ban_author";

/** review_reports の id は数(bigint)。URL の文字列のまま渡し、DB に変換させる(これまでと同じ) */
const reviewReportId = (id: string) => id as unknown as number;

/**
 * 報告の処理。
 *  - dismiss: 問題なしとして閉じる
 *  - delete_content: 日記の投稿を削除 / レビューを非表示にして閉じる
 *  - ban_author: 投稿者をBANして閉じる(投稿は残す。削除したければ delete_content を先に)
 */
export async function resolveReport(admin: AdminUser, kind: ReportKind, reportId: string, action: ReportAction, banReason = ""): Promise<void> {
  if (kind === "diary") {
    const report = await asService((trx) =>
      trx.selectFrom("diary_reports").select(["id", "entry_id", "reported_user_id", "status"]).where("id", "=", reportId).executeTakeFirst(),
    );
    if (!report) throw new ModerationError("報告が見つかりません", 404);

    if (action === "delete_content") {
      // 投稿が既に削除されていても、報告は処理済みにできる(=本人が消した場合など)
      const entryId = report.entry_id;
      const entry = entryId ? await asService((trx: Db) => trx.selectFrom("diary_entries").select("id").where("id", "=", entryId).executeTakeFirst()) : undefined;
      if (entry) await deleteDiaryEntry(admin, entry.id);
    } else if (action === "ban_author") {
      if (!report.reported_user_id) throw new ModerationError("投稿者のアカウントは既に削除されています", 409);
      await banUser(admin, report.reported_user_id, banReason || "報告を受けての対応");
    }

    const status = action === "dismiss" ? ("dismissed" as const) : ("actioned" as const);
    await orFail(() => asService((trx) => trx.updateTable("diary_reports").set({ status }).where("id", "=", reportId).execute()), "報告を更新できませんでした");
    await audit(admin, `report.diary.${action}`, "diary_report", reportId, { status });
    return;
  }

  const report = await asService((trx) =>
    trx.selectFrom("review_reports").select(["id", "review_id"]).where("id", "=", reviewReportId(reportId)).executeTakeFirst(),
  );
  if (!report) throw new ModerationError("通報が見つかりません", 404);

  if (action === "delete_content") {
    await orFail(
      () => asService((trx) => trx.updateTable("reviews").set({ status: "hidden" }).where("id", "=", report.review_id).execute()),
      "レビューを非表示にできませんでした",
    );
  } else if (action === "ban_author") {
    const review = await asService((trx) => trx.selectFrom("reviews").select("user_id").where("id", "=", report.review_id).executeTakeFirst());
    if (!review) throw new ModerationError("レビューが見つかりません", 404);
    await banUser(admin, review.user_id, banReason || "レビューの通報を受けての対応");
  }

  await orFail(
    () => asService((trx) => trx.updateTable("review_reports").set({ resolved: true }).where("id", "=", reviewReportId(reportId)).execute()),
    "通報を更新できませんでした",
  );
  await audit(admin, `report.review.${action}`, "review_report", reportId);
}

export async function setReviewStatus(admin: AdminUser, reviewId: string, status: "visible" | "hidden"): Promise<void> {
  const review = await asService((trx) => trx.selectFrom("reviews").select("id").where("id", "=", reviewId).executeTakeFirst());
  if (!review) throw new ModerationError("レビューが見つかりません", 404);
  await orFail(() => asService((trx) => trx.updateTable("reviews").set({ status }).where("id", "=", reviewId).execute()), "更新できませんでした");
  await audit(admin, `review.${status}`, "review", reviewId);
}

export async function setDeveloperStatus(admin: AdminUser, userId: string, status: "approved" | "suspended"): Promise<void> {
  const developer = await asService((trx) => trx.selectFrom("developers").select("user_id").where("user_id", "=", userId).executeTakeFirst());
  if (!developer) throw new ModerationError("開発者が見つかりません", 404);
  const patch = status === "approved" ? { status, verified_at: new Date().toISOString() } : { status };
  await orFail(() => asService((trx) => trx.updateTable("developers").set(patch).where("user_id", "=", userId).execute()), "更新できませんでした");
  await audit(admin, `developer.${status}`, "developer", userId);
}

export async function setAppStatus(admin: AdminUser, appId: string, status: "published" | "suspended"): Promise<void> {
  const app = await asService((trx) => trx.selectFrom("apps").select(["id", "status"]).where("id", "=", appId).executeTakeFirst());
  if (!app) throw new ModerationError("アプリが見つかりません", 404);
  if (status === "published") {
    // 公開できるのは、公開済みのリリースが1つ以上あるアプリだけ(空のアプリを出さない)
    const { count } = await asService((trx) =>
      trx
        .selectFrom("app_releases")
        .select((eb) => eb.fn.countAll<number>().as("count"))
        .where("app_id", "=", appId)
        .where("status", "=", "published")
        .executeTakeFirstOrThrow(),
    );
    if (!Number(count)) throw new ModerationError("公開中のリリースがないので、公開にできません", 409);
  }
  await orFail(() => asService((trx) => trx.updateTable("apps").set({ status }).where("id", "=", appId).execute()), "更新できませんでした");
  await audit(admin, `app.${status}`, "app", appId, { from: app.status });
}
