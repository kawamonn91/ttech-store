import { beforeAll, describe, expect, it } from "vitest";
import { readLocalEnv } from "../../support/env";
import type { PersonaKey } from "../../support/fixtures";
import { BASE_URL, credential, fixtures, resetFixtures } from "../../support/http";

// ストアアプリのアカウント画面の API(/api/v1/me/account)が、アプリがこれまで PostgREST に送っていた読み取りと同じ結果を返すこと
const env = readLocalEnv();

async function rest(p: PersonaKey, query: string) {
  const token = await credential(p, "bearer");
  const res = await fetch(`${env.NEXT_PUBLIC_SUPABASE_URL}/rest/v1/${query}`, { headers: { apikey: env.NEXT_PUBLIC_SUPABASE_ANON_KEY, Authorization: `Bearer ${token}` } });
  expect(res.ok).toBe(true);
  return res.json();
}

beforeAll(async () => {
  await resetFixtures();
});

describe("GET /api/v1/me/account", () => {
  it.each(["dev1", "admin", "user1"] as const)("%s: PostgREST に直接送った結果と同じ", async (p) => {
    const me = fixtures().personas[p].id;
    const res = await fetch(`${BASE_URL}/api/v1/me/account`, { headers: { Authorization: `Bearer ${await credential(p, "bearer")}` } });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { role: string; apps: unknown; pending_releases: unknown };

    const [profile] = (await rest(p, `profiles?id=eq.${me}&select=role`)) as { role: string }[];
    expect(body.role).toBe(profile.role);
    expect(body.apps).toEqual(
      await rest(p, `apps?developer_id=eq.${me}&select=name,status,app_releases(version_name,status,auto_approved,policy_verdict,created_at)&order=created_at.desc`),
    );
    const pending = profile.role === "admin" ? await rest(p, "app_releases?status=in.(scanned,approved)&select=id,version_name,status,policy_findings,apps(name,developers(name))&order=created_at.desc") : [];
    expect(body.pending_releases).toEqual(pending);
  });

  it("ログインなしは 401", async () => {
    expect((await fetch(`${BASE_URL}/api/v1/me/account`)).status).toBe(401);
  });
});
