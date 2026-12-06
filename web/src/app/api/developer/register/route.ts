import { asService, isUniqueViolation } from "@/lib/db";
import { firstIssue, nameProblem, RegisterBody, requireUser } from "@/lib/developer";
import { internalError, jsonError, jsonOk, parseJsonBody } from "@/lib/http";
import { sendAdminMail } from "@/lib/mail";
import { developerRegisteredMail } from "@/lib/notify";

/**
 * 開発者としての会員登録。誰でも登録でき、承認を待たずにすぐ使える
 * (アプリは、APKの自動審査を通ったものだけが自動で公開され、疑いがあれば運営が確認するため)。
 *
 * 条件: ログイン済み・メールアドレスの確認済み・開発者向け規約への同意・BANされていない・停止中でない。
 * 開発者名は、大文字小文字を区別せず重複できず、運営・他社・公的機関を思わせる語は使えない。
 */
export async function POST(request: Request) {
  const auth = await requireUser();
  if ("response" in auth) return auth.response;
  const { user } = auth;

  const body = await parseJsonBody(request, RegisterBody);
  if (!body.success) return jsonError(firstIssue(body.error), 400);
  if (!user.emailConfirmed) {
    return jsonError("メールアドレスの確認が済んでいません。届いた確認メールのリンクを開いてから、もう一度お試しください", 403, { code: "email_unconfirmed" });
  }
  const problem = nameProblem(body.data.name);
  if (problem) return jsonError(problem, 400);
  const contactEmail = body.data.contactEmail ?? user.email;
  if (!contactEmail) return jsonError("連絡先のメールアドレスを入力してください", 400);

  try {
    const existing = await asService((trx) => trx.selectFrom("developers").select("status").where("user_id", "=", user.id).executeTakeFirst());
    if (existing?.status === "suspended") return jsonError("この開発者アカウントは停止されています。運営にお問い合わせください", 403, { code: "suspended" });
    if (existing?.status === "approved") return jsonOk({ ok: true, already: true });

    const row = {
      name: body.data.name,
      contact_email: contactEmail,
      website: body.data.website ?? null,
      status: "approved" as const,
      review_mode: "auto" as const,
      terms_accepted_at: new Date().toISOString(),
    };
    // 以前の申請フォームで「承認待ち(pending)」になっている人は、そのまま承認済みにする
    try {
      await asService(async (trx) => {
        if (existing) await trx.updateTable("developers").set(row).where("user_id", "=", user.id).execute();
        else await trx.insertInto("developers").values({ user_id: user.id, ...row }).execute();
      });
    } catch (error) {
      if (isUniqueViolation(error as { code?: string; message: string })) {
        return jsonError("その開発者名は、すでに使われています。別の名前にしてください", 409);
      }
      throw error;
    }

    // 運営への知らせ(参考)。送れなくても、登録は成功させる
    await sendAdminMail(developerRegisteredMail({ name: body.data.name, contactEmail, website: body.data.website ?? null }), fetch, { kind: "developer_registered", id: user.id }).catch((e) => console.warn("開発者の登録の通知を送れませんでした:", e instanceof Error ? e.message : e));

    return jsonOk({ ok: true });
  } catch (e) {
    return internalError(e);
  }
}
