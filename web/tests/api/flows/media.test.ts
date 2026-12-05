import { beforeAll, describe, expect, it } from "vitest";
import { readLocalEnv } from "../../support/env";
import { api, resetFixtures } from "../../support/http";
import type { Fixtures } from "../../support/fixtures";

// アプリの画像のルート(/media/app/...)。R2 から返し、無ければ Supabase Storage から返す(移行の途中の戻り道)。
const env = readLocalEnv();
for (const k of ["R2_ACCOUNT_ID", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "R2_BUCKET", "R2_ENDPOINT"]) process.env[k] = env[k];

const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");
let fx: Fixtures;
let r2: typeof import("../../../src/lib/r2");

beforeAll(async () => {
  fx = await resetFixtures();
  r2 = await import("../../../src/lib/r2");
});

describe("アプリの画像のルート", () => {
  it("R2 にある画像は 200・image/png・長くキャッシュ", async () => {
    const path = `${fx.apps.published.id}/icon-1.png`;
    await r2.putObject(r2.mediaKey("app-media", path), PNG, "image/png");
    const res = await fetch(`http://127.0.0.1:3100/media/app/${path}`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/png");
    expect(res.headers.get("cache-control")).toContain("immutable");
    expect(Buffer.from(await res.arrayBuffer())).toEqual(PNG);
  });

  it("Supabase Storage にだけある画像も返す(戻り道)", async () => {
    const path = `${fx.apps.published.id}/shot-legacy-${Date.now()}.png`;
    const up = await fetch(`${env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/app-media/${path}`, {
      method: "POST",
      headers: { apikey: env.SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`, "Content-Type": "image/png", "x-upsert": "true" },
      body: PNG,
    });
    expect(up.ok).toBe(true);
    const res = await fetch(`http://127.0.0.1:3100/media/app/${path}`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/png");
    expect(Buffer.from(await res.arrayBuffer())).toEqual(PNG);
  });

  it.each(["/media/app/..%2F..%2Fetc/passwd", "/media/app/a/b.exe", "/media/app/only.png", `/media/app/nope/missing-${Date.now()}.png`])("%s は 404", async (p) => {
    expect((await api(p)).status).toBe(404);
  });
});
