import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { generateSecret, generateURI, verify } from "otplib";
import QRCode from "qrcode";
import { withDb } from "./db";
import { env } from "./env";

/**
 * TOTP(2段階認証)。Better Auth の twoFactor プラグインは使わず、セッションの aal を自前で上げる(フェーズ4 の方針)。
 * 秘密鍵は AES-256-GCM で暗号化して mfa_totp に置く。鍵は MFA_ENCRYPTION_KEY(32バイトの16進)。
 * コードは 30秒・6桁・前後1枠まで許し、使った時間枠より前(同じ枠を含む)のコードは拒む(使い回しを防ぐ)。
 */
const ISSUER = "T-tech Store";
const TOLERANCE_SECONDS = 30;

function key(): Buffer {
  return Buffer.from(env.mfaEncryptionKey(), "hex");
}

/** "iv.tag.ciphertext"(それぞれ base64url) */
export function encryptSecret(secret: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
  const ciphertext = Buffer.concat([cipher.update(secret, "utf8"), cipher.final()]);
  return [iv, cipher.getAuthTag(), ciphertext].map((b) => b.toString("base64url")).join(".");
}

export function decryptSecret(payload: string): string {
  const [iv, tag, ciphertext] = payload.split(".").map((s) => Buffer.from(s, "base64url"));
  if (!iv || !tag || !ciphertext) throw new Error("暗号化された秘密鍵の形が正しくありません");
  const decipher = createDecipheriv("aes-256-gcm", key(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
}

/**
 * コードを確かめる(DB に触れない部分。単体テスト用に分けている)。
 * 正しければ一致した時間枠の番号を、違えば null を返す。afterStep 以下の時間枠のコードは拒む。
 */
export async function checkCode(secret: string, code: string, afterStep: number | null): Promise<number | null> {
  if (!/^\d{6}$/.test(code)) return null;
  const result = await verify({
    secret,
    token: code,
    epochTolerance: TOLERANCE_SECONDS,
    ...(afterStep !== null ? { afterTimeStep: afterStep } : {}),
  }).catch(() => null);
  if (!result?.valid) return null;
  return "timeStep" in result && typeof result.timeStep === "number" ? result.timeStep : null;
}

/** 登録を始める。確認済みの鍵があれば例外(置き換えるときは先に removeTotp)。確認前の鍵は上書きする */
export async function startEnrollment(userId: string, email: string): Promise<{ secret: string; uri: string; qrSvgDataUrl: string }> {
  const secret = generateSecret();
  await withDb(async (trx) => {
    const current = await trx.selectFrom("mfa_totp").select("verified_at").where("user_id", "=", userId).executeTakeFirst();
    if (current?.verified_at) throw new Error("2段階認証は登録済みです");
    const ciphertext = encryptSecret(secret);
    await trx
      .insertInto("mfa_totp")
      .values({ user_id: userId, secret_ciphertext: ciphertext })
      .onConflict((oc) => oc.column("user_id").doUpdateSet({ secret_ciphertext: ciphertext, verified_at: null, last_used_step: null, created_at: new Date().toISOString() }))
      .execute();
  });
  const uri = generateURI({ issuer: ISSUER, label: email, secret });
  const svg = await QRCode.toString(uri, { type: "svg" });
  return { secret, uri, qrSvgDataUrl: `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}` };
}

/** 登録の途中の鍵でコードを確かめ、正しければ確認済みにする */
export async function confirmEnrollment(userId: string, code: string): Promise<boolean> {
  return withDb(async (trx) => {
    const row = await trx.selectFrom("mfa_totp").select(["secret_ciphertext", "verified_at"]).where("user_id", "=", userId).forUpdate().executeTakeFirst();
    if (!row || row.verified_at) return false;
    const step = await checkCode(decryptSecret(row.secret_ciphertext), code, null);
    if (step === null) return false;
    await trx.updateTable("mfa_totp").set({ verified_at: new Date().toISOString(), last_used_step: step }).where("user_id", "=", userId).execute();
    return true;
  });
}

/** 確認済みの鍵でコードを確かめる。同じ時間枠(とそれより前)のコードの2回目は false */
export async function verifyCode(userId: string, code: string): Promise<boolean> {
  return withDb(async (trx) => {
    const row = await trx
      .selectFrom("mfa_totp")
      .select(["secret_ciphertext", "last_used_step"])
      .where("user_id", "=", userId)
      .where("verified_at", "is not", null)
      .forUpdate()
      .executeTakeFirst();
    if (!row) return false;
    const step = await checkCode(decryptSecret(row.secret_ciphertext), code, row.last_used_step === null ? null : Number(row.last_used_step));
    if (step === null) return false;
    await trx.updateTable("mfa_totp").set({ last_used_step: step }).where("user_id", "=", userId).execute();
    return true;
  });
}

export async function hasVerifiedTotp(userId: string): Promise<boolean> {
  const row = await withDb((trx) => trx.selectFrom("mfa_totp").select("user_id").where("user_id", "=", userId).where("verified_at", "is not", null).executeTakeFirst());
  return Boolean(row);
}

export async function removeTotp(userId: string): Promise<void> {
  await withDb((trx) => trx.deleteFrom("mfa_totp").where("user_id", "=", userId).execute());
}

/** セッションを2段階認証済み(aal2)にする */
export async function markSessionAal2(sessionId: string): Promise<void> {
  await withDb((trx) => trx.updateTable("ba_session").set({ aal: "aal2", updatedAt: new Date().toISOString() }).where("id", "=", sessionId).execute());
}
