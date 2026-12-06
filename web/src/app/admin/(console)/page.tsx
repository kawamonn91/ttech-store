import Link from "next/link";
import { redirect } from "next/navigation";
import { getAdminUser } from "@/lib/admin";
import { APP_STATUS_LABEL } from "@/lib/release-status";
import { jsonArrayFrom } from "kysely/helpers/postgres";
import { withDb } from "@/lib/db";

export default async function AdminHome() {
  if (!(await getAdminUser())) redirect("/admin/login");
  const apps = await withDb((trx) =>
    trx
      .selectFrom("apps")
      .select((eb) => [
        "apps.id",
        "apps.name",
        "apps.package_name",
        "apps.status",
        "apps.download_count",
        jsonArrayFrom(eb.selectFrom("app_releases").select("app_releases.status").whereRef("app_releases.app_id", "=", "apps.id")).as("app_releases"),
      ])
      .orderBy("apps.created_at", "desc")
      .execute(),
  );

  // 承認待ち(検査が終わって公開を待っている)リリースがあるアプリを目立たせる
  const rows = apps.map((a) => ({
    ...a,
    waiting: a.app_releases.filter((r) => r.status === "scanned").length,
  }));

  return (
    <>
      <h1 className="mb-4 text-xl font-bold">アプリ一覧</h1>
      {rows.length === 0 ? (
        <p className="text-muted">
          まだアプリがありません。<Link href="/admin/apps/new" className="text-brand underline">新規アプリ</Link>から登録してください。
        </p>
      ) : (
        <ul className="space-y-2">
          {rows.map((a) => (
            <li key={a.id}>
              <Link
                href={`/admin/apps/${a.id}`}
                className="flex items-center justify-between rounded-xl border border-border bg-surface px-4 py-3 hover:border-brand"
              >
                <div className="min-w-0">
                  <div className="font-semibold">{a.name}</div>
                  <div className="truncate text-xs text-muted">{a.package_name}</div>
                </div>
                <div className="flex shrink-0 items-center gap-3 text-sm">
                  {a.waiting > 0 && <span className="rounded-full bg-brand px-2 py-0.5 text-xs text-brand-foreground">承認待ち {a.waiting}</span>}
                  <span className="text-muted">{a.download_count} DL</span>
                  <span>{APP_STATUS_LABEL[a.status]?.label ?? a.status}</span>
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
