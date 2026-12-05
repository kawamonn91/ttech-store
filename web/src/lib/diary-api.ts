import { z } from "zod";
import { currentUserFromBearer, type CurrentUser } from "./current-user";
import { asUser, isUuid, type Db } from "./db";
import { internalError, jsonError } from "./http";

// 日記アプリ向けの API(src/app/api/v1/diary/)の共通部分。
// ログインは Bearer だけ。中身はすべて asUser で動かすので、RLS がそのまま効く(誰が何を見られるかは PostgREST の頃と同じ)。

/** DB のエラーを、日記アプリに返す応答にする */
export function diaryErrorResponse(e: unknown): Response {
  const code = (e as { code?: string } | null)?.code;
  const message = e instanceof Error ? e.message : String(e);
  if (code === "P0001") return jsonError(message, 400); // 関数の raise exception(日本語の文言)
  if (code === "42501") return jsonError("この操作はできません", 403); // RLS の拒否
  if (code === "23505") return jsonError("すでに登録されています", 409);
  if (code === "23503") return jsonError("相手が見つかりません", 404);
  if (code === "23514" || code === "22P02" || code === "22007" || code === "22008") return jsonError("入力が正しくありません", 400); // CHECK 制約・型の変換
  return internalError(e);
}

/**
 * Bearer でログインした人として fn を動かす。ログインしていなければ 401。
 * fn が Response を返せばそのまま返し、DB のエラーは diaryErrorResponse で変換する。
 */
export async function withDiaryUser(request: Request, fn: (user: CurrentUser) => Promise<Response>): Promise<Response> {
  const user = await currentUserFromBearer(request);
  if (!user) return jsonError("ログインしてください", 401);
  try {
    return await fn(user);
  } catch (e) {
    return diaryErrorResponse(e);
  }
}

/** 本人として DB を使う(withDiaryUser の中で) */
export function asDiaryUser<T>(user: CurrentUser, fn: (trx: Db) => Promise<T>): Promise<T> {
  return asUser({ id: user.id, aal: user.aal }, fn);
}

export const noContent = () => new Response(null, { status: 204 });
export const created = (body: unknown = {}) => Response.json(body, { status: 201 });

/** 文字数(DB の char_length と同じく、絵文字なども1文字として数える) */
const chars = (s: string) => [...s].length;
const uuid = z.string().refine(isUuid, "UUID ではありません");

/** 写真のパスは、本人のフォルダ(diary/<自分のID>/)のものだけ受け付ける(他人の写真を自分の投稿に付けて見せられないように) */
export function ownPhotoPath(userId: string) {
  return z
    .string()
    .max(300)
    .refine((p) => {
      const name = p.slice(`diary/${userId}/`.length);
      return p.startsWith(`diary/${userId}/`) && /^[A-Za-z0-9_-][A-Za-z0-9._-]*$/.test(name) && !name.includes("..");
    }, "写真のパスが正しくありません");
}

export function entryInput(userId: string) {
  return z.object({
    id: uuid,
    body: z.string().refine((s) => chars(s) >= 1 && chars(s) <= 280, "本文は1〜280文字にしてください"),
    visibility: z.enum(["private", "friends", "public"]),
    photo_path: ownPhotoPath(userId).nullish(),
    mentioned_user_ids: z.array(uuid).max(100).default([]),
  });
}

export function restoreInput(userId: string) {
  return z
    .array(entryInput(userId).extend({ entry_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }))
    .max(500);
}

export const reportInput = z.object({
  entry_id: uuid,
  reason: z.string().min(1).max(50),
  detail: z.string().max(500).nullish(),
});

/** JSON の本文を読む。読めなければ null */
export async function readJson(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    return null;
  }
}

export { uuid as uuidSchema };
