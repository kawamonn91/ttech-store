"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { ensureAdminDeveloper } from "@/lib/admin";
import { DEVELOPER_LIMITS, PACKAGE_RE, SLUG_RE } from "@/lib/app-rules";
import { asService, isUniqueViolation } from "@/lib/db";
import { ModerationError, setAppStatus as setAppStatusWithAudit } from "@/lib/moderation";
import { getAdminUser } from "@/lib/supabase";

async function requireAdminOrThrow() {
  const admin = await getAdminUser();
  if (!admin) throw new Error("管理者としてログインしてください");
  return admin;
}

const AppFields = z.object({
  slug: z.string().regex(SLUG_RE, "スラッグは半角英小文字・数字・ハイフンで2〜63文字"),
  packageName: z.string().regex(PACKAGE_RE, "パッケージ名の形式が正しくありません (例: com.example.app)"),
  name: z.string().min(1, "名前を入力してください").max(60),
  shortDesc: z.string().max(DEVELOPER_LIMITS.maxShortDesc).default(""),
  description: z.string().max(4000).default(""),
  categoryId: z.coerce.number().int().positive().optional(),
});

function formToObject(form: FormData) {
  const raw = Object.fromEntries(form.entries());
  return { ...raw, categoryId: raw.categoryId || undefined };
}

export interface ActionState {
  error?: string;
}

export async function createApp(_prev: ActionState, form: FormData): Promise<ActionState> {
  const admin = await requireAdminOrThrow();
  const parsed = AppFields.safeParse(formToObject(form));
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const f = parsed.data;

  await ensureAdminDeveloper(admin);
  let id: string;
  try {
    const created = await asService((trx) =>
      trx
        .insertInto("apps")
        .values({
          slug: f.slug,
          package_name: f.packageName,
          name: f.name,
          short_desc: f.shortDesc,
          description: f.description,
          category_id: f.categoryId ?? null,
          developer_id: admin.id,
          status: "draft",
        })
        .returning("id")
        .executeTakeFirstOrThrow(),
    );
    id = created.id;
  } catch (e) {
    const error = e as { code?: string; message: string };
    return { error: isUniqueViolation(error) ? "同じスラッグまたはパッケージ名のアプリが既にあります" : error.message };
  }
  redirect(`/admin/apps/${id}`);
}

/** DB の更新を行い、失敗したら画面に出す文言を返す */
async function tryUpdate(run: () => Promise<unknown>): Promise<ActionState | null> {
  try {
    await run();
    return null;
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}

export async function updateApp(appId: string, _prev: ActionState, form: FormData): Promise<ActionState> {
  await requireAdminOrThrow();
  const parsed = AppFields.omit({ slug: true, packageName: true }).safeParse(formToObject(form));
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const f = parsed.data;

  const failed = await tryUpdate(() =>
    asService((trx) =>
      trx
        .updateTable("apps")
        .set({ name: f.name, short_desc: f.shortDesc, description: f.description, category_id: f.categoryId ?? null })
        .where("id", "=", appId)
        .execute(),
    ),
  );
  if (failed) return failed;
  revalidatePath(`/admin/apps/${appId}`);
  return {};
}

/** アプリ自体の公開・公開停止。公開には「公開中のリリース」が1つ以上必要。管理アプリからの操作と同じく監査ログに残す */
export async function setAppStatus(appId: string, status: "published" | "suspended"): Promise<ActionState> {
  const admin = await requireAdminOrThrow();
  try {
    await setAppStatusWithAudit(admin, appId, status);
  } catch (e) {
    if (e instanceof ModerationError) return { error: e.message };
    throw e;
  }
  revalidatePath(`/admin/apps/${appId}`);
  revalidatePath("/admin");
  return {};
}

export async function setFeatured(appId: string, featured: boolean): Promise<ActionState> {
  await requireAdminOrThrow();
  const failed = await tryUpdate(() => asService((trx) => trx.updateTable("apps").set({ featured }).where("id", "=", appId).execute()));
  if (failed) return failed;
  revalidatePath(`/admin/apps/${appId}`);
  return {};
}

/** 画像アップロード(ブラウザから Storage へ直接)の後に、パスを apps に反映する */
export async function saveMedia(
  appId: string,
  change: { icon?: string; addScreenshot?: string; removeScreenshot?: string },
): Promise<ActionState> {
  await requireAdminOrThrow();
  const app = await asService((trx) => trx.selectFrom("apps").select("screenshots").where("id", "=", appId).executeTakeFirst());
  if (!app) return { error: "アプリが見つかりません" };

  const update: { icon_path?: string; screenshots?: string[] } = {};
  if (change.icon) update.icon_path = change.icon;
  let shots: string[] = app.screenshots ?? [];
  if (change.addScreenshot) shots = [...shots, change.addScreenshot].slice(0, DEVELOPER_LIMITS.maxScreenshots);
  if (change.removeScreenshot) shots = shots.filter((s) => s !== change.removeScreenshot);
  if (change.addScreenshot || change.removeScreenshot) update.screenshots = shots;
  if (Object.keys(update).length === 0) return {};

  const failed = await tryUpdate(() => asService((trx) => trx.updateTable("apps").set(update).where("id", "=", appId).execute()));
  if (failed) return failed;
  revalidatePath(`/admin/apps/${appId}`);
  return {};
}
