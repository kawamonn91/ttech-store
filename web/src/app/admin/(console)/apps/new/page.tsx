import { asService } from "@/lib/db";
import { AppForm } from "../../AppForm";
import { createApp } from "../../actions";

export default async function NewAppPage() {
  const categories = await asService((trx) => trx.selectFrom("categories").select(["id", "name"]).orderBy("sort_order").execute());
  return (
    <>
      <h1 className="mb-4 text-xl font-bold">新規アプリ</h1>
      <p className="mb-4 text-sm text-muted">まず基本情報を登録します。アイコン・スクリーンショット・APKは次の画面で追加します。</p>
      <AppForm action={createApp} categories={categories ?? []} />
    </>
  );
}
