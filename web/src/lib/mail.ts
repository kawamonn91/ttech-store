import { appendFileSync } from "node:fs";
import { env } from "./env";

export interface MailMessage {
  subject: string;
  text: string;
}

/** 送信先・APIキーが未設定のとき。呼び出し側は 503 を返し、DB側の報告登録自体には影響させない */
export class MailNotConfiguredError extends Error {}

/**
 * Resend の API でメールを送る。
 * 本文はテキストのみ(利用者が書いた内容を含むため、HTMLとして解釈させない)。
 */
async function sendWithResend(apiKey: string, to: string, message: MailMessage, fetchImpl: typeof fetch): Promise<void> {
  const res = await fetchImpl("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from: env.mailFrom(), to: [to], subject: message.subject, text: message.text }),
  });
  if (!res.ok) throw new Error(`メール送信に失敗しました (${res.status}): ${await res.text().catch(() => "")}`);
}

/** テストで、送ったメールを見分けるための印(種類と対象の ID)。本番の送信には使わない */
export interface MailTag {
  kind: string;
  id: string;
}

/**
 * テストのときだけ使う受け口。環境変数 MAIL_SINK_FILE があれば、実際には送らず、そのファイルに JSON を1行ずつ追記する
 * (本番では設定しない。手元の検証環境は write-local-env.mjs が設定する)。
 */
function writeToSink(to: string, message: MailMessage, tag?: MailTag): boolean {
  const file = process.env.MAIL_SINK_FILE;
  if (!file) return false;
  appendFileSync(file, `${JSON.stringify({ to, subject: message.subject, text: message.text, ...tag })}
`);
  return true;
}

/** 運営(管理者)宛のメールを送る */
export async function sendAdminMail(message: MailMessage, fetchImpl: typeof fetch = fetch, tag?: MailTag): Promise<void> {
  if (writeToSink("(admin)", message, tag)) return;
  const to = env.adminNotifyEmail();
  if (!to) throw new MailNotConfiguredError("RESEND_API_KEY / ADMIN_NOTIFY_EMAIL が未設定です");
  await sendMailTo(to, message, fetchImpl);
}

/**
 * 任意の宛先(開発者など)へメールを送る。差出人がドメイン未認証(既定の onboarding@resend.dev)のうちは、
 * Resend が自分のアカウントのメールアドレス宛にしか送らせないため、他人宛は失敗する。
 * 呼び出し側は、失敗しても本来の処理(審査の結果の反映など)を止めないこと。
 */
export async function sendMailTo(to: string, message: MailMessage, fetchImpl: typeof fetch = fetch, tag?: MailTag): Promise<void> {
  if (writeToSink(to, message, tag)) return;
  const apiKey = env.resendApiKey();
  if (!apiKey) throw new MailNotConfiguredError("RESEND_API_KEY が未設定です");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) throw new Error("宛先のメールアドレスが不正です");
  await sendWithResend(apiKey, to, message, fetchImpl);
}

/**
 * メールアドレスの確認のメール(Better Auth の登録)。RESEND_API_KEY が無ければ送らずにログに出すだけ
 * (ほかのメールと同じく、メールの設定が無くても登録の処理そのものは止めない)。
 */
export async function sendVerificationMail(to: string, url: string, fetchImpl: typeof fetch = fetch): Promise<void> {
  const message = {
    subject: "メールアドレスの確認",
    text: `T-tech Store へのご登録ありがとうございます。\n次のリンクを開くと、メールアドレスの確認が終わります。\n\n${url}\n\n心当たりがない場合は、このメールを破棄してください。`,
  };
  try {
    await sendMailTo(to, message, fetchImpl);
  } catch (e) {
    if (e instanceof MailNotConfiguredError) {
      console.warn("確認のメールを送れません(RESEND_API_KEY が未設定)。宛先:", to);
      return;
    }
    throw e;
  }
}
