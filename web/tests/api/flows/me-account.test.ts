import { beforeAll, describe, expect, it } from "vitest";
import { BASE_URL, credential, resetFixtures } from "../../support/http";
import { normalize } from "../normalize";

// ストアアプリのアカウント画面の API(/api/v1/me/account)。応答は、アプリがこれまで PostgREST に送っていた読み取りと
// 同じ結果だったときに記録したスナップショットと比べる(フェーズ6 で PostgREST を外した)

beforeAll(async () => {
  await resetFixtures();
});

describe("GET /api/v1/me/account", () => {
  it.each(["dev1", "admin", "user1"] as const)("%s: PostgREST に直接送った結果と同じ", async (p) => {
    const res = await fetch(`${BASE_URL}/api/v1/me/account`, { headers: { Authorization: `Bearer ${await credential(p, "bearer")}` } });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { role: string; apps: unknown; pending_releases: unknown };

    expect(normalize(body)).toMatchSnapshot();
  });

  it("ログインなしは 401", async () => {
    expect((await fetch(`${BASE_URL}/api/v1/me/account`)).status).toBe(401);
  });
});
