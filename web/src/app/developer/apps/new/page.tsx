import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/developer";
import { asService } from "@/lib/db";
import { NewAppForm } from "./NewAppForm";
import { Breadcrumbs } from "@/components/Breadcrumbs";

export const metadata: Metadata = { title: "アプリを登録" };
export const dynamic = "force-dynamic";

export default async function NewAppPage() {
  const user = await getSessionUser();
  if (!user) redirect("/login?next=/developer/apps/new");

  const { developer, categories } = await asService(async (trx) => ({
    developer: await trx.selectFrom("developers").select("status").where("user_id", "=", user.id).executeTakeFirst(),
    categories: await trx.selectFrom("categories").select(["id", "name"]).orderBy("sort_order").execute(),
  }));
  if (developer?.status !== "approved") redirect("/developer");

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <div>
        <Breadcrumbs items={[{ label: "開発者ダッシュボード", href: "/developer" }, { label: "アプリを登録" }]} />
        <h1 className="mt-1 text-xl font-bold">アプリを登録</h1>
        <p className="text-sm text-muted">まず、アプリの基本情報を登録します。次の画面で、アイコン・スクリーンショットとAPKをアップロードします。</p>
      </div>
      <div className="rounded-xl border border-border bg-surface p-5">
        <NewAppForm categories={categories} />
      </div>
    </div>
  );
}
