import Link from "next/link";
import { redirect } from "next/navigation";
import { listPendingReleases, listPrivateApps } from "@/lib/admin-queries";
import { jsonObjectFrom } from "kysely/helpers/postgres";
import { aalOf } from "@/lib/current-user";
import { asService, asUser } from "@/lib/db";
import { APP_STATUS_LABEL } from "@/lib/release-status";
import { adminStepUpDone, sessionClient, verifiedTotpFactor } from "@/lib/supabase";
import { DeleteAccountButton } from "./DeleteAccountButton";
import { PendingReleases } from "./PendingReleases";
import { PrivateApps } from "./PrivateApps";
import { ProfileForm } from "./ProfileForm";
import { TotpSetup } from "./TotpSetup";
import { Breadcrumbs } from "@/components/Breadcrumbs";

export const dynamic = "force-dynamic";

/** 管理者向けの欄は、読み込めなくてもマイページ全体は表示する(例: DBの更新が未適用のとき) */
function orEmpty<T>(promise: Promise<T[]>): Promise<T[]> {
  return promise.catch((e) => {
    console.error(e);
    return [];
  });
}

export default async function AccountPage() {
  const supabase = await sessionClient();
  const { data: userData } = await supabase.auth.getUser();
  const user = userData.user;
  if (!user) redirect("/login?next=/account");

  const { data: session } = await supabase.auth.getSession();
  const me = { id: user.id, aal: aalOf(session.session?.access_token) };
  const { profile, developer } = await asUser(me, async (trx) => ({
    profile: await trx.selectFrom("profiles").select(["display_name", "role", "created_at"]).where("id", "=", user.id).executeTakeFirst(),
    developer: await trx.selectFrom("developers").select(["status", "name", "created_at"]).where("user_id", "=", user.id).executeTakeFirst(),
  }));

  const isAdminRole = profile?.role === "admin";
  const admin = isAdminRole && (await adminStepUpDone(supabase, user));
  // role は admin だが、2段階認証(aal2)が済んでいないので管理者の操作ができない状態。
  // 管理メニューを黙って消すのではなく、認証すれば出ることを案内する
  const needsStepUp = isAdminRole && !admin;
  const totpFactor = isAdminRole ? verifiedTotpFactor(user) : null;
  const [myApps, downloads, pendingReleases, privateApps] = await Promise.all([
    developer
      ? asService((trx) =>
          trx.selectFrom("apps").select(["id", "slug", "name", "status", "download_count"]).where("developer_id", "=", user.id).orderBy("created_at", "desc").execute(),
        )
      : Promise.resolve(null),
    asService((trx) =>
      trx
        .selectFrom("downloads")
        .select((eb) => [
          "downloads.created_at",
          jsonObjectFrom(
            eb
              .selectFrom("app_releases")
              .select((eb2) => [
                "app_releases.version_name",
                jsonObjectFrom(eb2.selectFrom("apps").select(["apps.slug", "apps.name"]).whereRef("apps.id", "=", "app_releases.app_id")).as("app"),
              ])
              .whereRef("app_releases.id", "=", "downloads.release_id"),
          ).as("release"),
        ])
        .where("downloads.user_id", "=", user.id)
        .orderBy("downloads.created_at", "desc")
        .limit(20)
        .execute(),
    ),
    admin ? orEmpty(listPendingReleases()) : [],
    admin ? orEmpty(listPrivateApps()) : [],
  ]);

  const provider = user.app_metadata?.provider === "google" ? "Google" : "メールアドレス";

  return (
    <div className="mx-auto max-w-2xl space-y-8">
      <Breadcrumbs items={[{ label: "マイページ" }]} />
      <div>
        <h1 className="text-xl font-bold">マイページ</h1>
        <p className="text-sm text-muted">{user.email}</p>
      </div>

      <Section title="認証状態">
        <dl className="grid grid-cols-[8rem_1fr] gap-y-1 text-sm">
          <dt className="text-muted">ログイン方法</dt>
          <dd>{provider}</dd>
          <dt className="text-muted">メール確認</dt>
          <dd>{user.email_confirmed_at ? "確認済み" : "未確認"}</dd>
          <dt className="text-muted">権限</dt>
          <dd>{isAdminRole ? "管理者" : developer?.status === "approved" ? "開発者" : "利用者"}</dd>
        </dl>
      </Section>

      <Section title="プロフィール">
        <ProfileForm initialName={profile?.display_name ?? ""} />
      </Section>

      {isAdminRole && (
        <Section title="2段階認証(管理者)">
          <TotpSetup initialFactor={totpFactor && { id: totpFactor.id, status: totpFactor.status }} />
        </Section>
      )}

      <Section title="開発者">
        {developer ? (
          <p className="text-sm">
            状態: {developer.status === "approved" ? "登録済み" : developer.status === "pending" ? "承認待ち" : "停止中"}
            {developer.status === "approved" && (
              <>
                {" "}
                ・{" "}
                <Link href="/developer" className="text-brand underline">
                  開発者ダッシュボードを開く
                </Link>
              </>
            )}
          </p>
        ) : (
          <p className="text-sm text-muted">
            自分のアプリを公開できます。登録は無料で、APKの自動審査を通れば、すぐに公開されます。{" "}
            <Link href="/developer" className="text-brand underline">
              開発者として登録する
            </Link>
          </p>
        )}
      </Section>

      {developer && (
        <Section title="作成したアプリ">
          {!myApps || myApps.length === 0 ? (
            <p className="text-sm text-muted">まだアプリがありません。</p>
          ) : (
            <ul className="space-y-2">
              {myApps.map((a) => (
                <li key={a.id} className="flex items-center justify-between rounded-xl border border-border bg-surface px-4 py-2.5 text-sm">
                  <span>{a.name}</span>
                  <span className="text-muted">
                    {APP_STATUS_LABEL[a.status]?.label ?? a.status} ・ {a.download_count} DL
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Section>
      )}

      {admin && (
        <Section title="承認待ちのリリース(管理者)">
          <PendingReleases items={pendingReleases} />
        </Section>
      )}

      {admin && (
        <Section title="管理者用アプリ">
          <PrivateApps items={privateApps} />
        </Section>
      )}

      {needsStepUp && (
        <Section title="管理者メニュー">
          <p className="text-sm text-muted">
            2段階認証が必要です。{" "}
            <Link href="/admin/login?next=/account" className="text-brand underline">
              認証する
            </Link>{" "}
            と、承認待ちのリリースや管理者用アプリがここに表示されます。
          </p>
        </Section>
      )}

      <Section title="ダウンロード履歴">
        <p className="mb-2 text-xs text-muted">
          プライバシー保護のため、端末に今インストールされているかはサーバーからは分かりません。インストール状況はストアアプリ内で確認できます。
        </p>
        {downloads.length === 0 ? (
          <p className="text-sm text-muted">まだダウンロード履歴がありません。</p>
        ) : (
          <ul className="space-y-1 text-sm">
            {downloads.map((d, i) => {
              const app = d.release?.app ?? null;
              return (
                <li key={i} className="flex justify-between text-muted">
                  <span className="text-foreground">{app?.name ?? "(削除済み)"}</span>
                  <span>{new Date(d.created_at).toLocaleDateString("ja-JP")}</span>
                </li>
              );
            })}
          </ul>
        )}
      </Section>

      <Section title="アカウントの削除">
        <DeleteAccountButton hasApps={Boolean(myApps && myApps.length > 0)} />
      </Section>
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section>
      <h2 className="mb-2 text-sm font-bold text-muted">{title}</h2>
      {children}
    </section>
  );
}
