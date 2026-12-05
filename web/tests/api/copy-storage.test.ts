import { beforeAll, describe, expect, it } from "vitest";
import { readLocalEnv } from "../support/env";

// scripts/ops/copy-storage-to-r2.mjs を、ローカルの Supabase Storage と偽の R2 で確かめる。
const env = readLocalEnv();
const scriptEnv = { ...process.env, ...env } as Record<string, string>;

/* eslint-disable @typescript-eslint/no-explicit-any -- .mjs のモジュールは型を持たない */
let copy: any;
let r2: typeof import("../../src/lib/r2");

const folder = `copy-test-${Date.now()}`;
const files: [string, Buffer][] = [
  [`${folder}/a.png`, Buffer.from("aaa")],
  [`${folder}/b.png`, Buffer.from("bbbbbb")],
  [`${folder}/deep/er/c.png`, Buffer.from("c")],
];

beforeAll(async () => {
  for (const k of ["R2_ACCOUNT_ID", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "R2_BUCKET", "R2_ENDPOINT"]) process.env[k] = env[k];
  for (const [path, body] of files) {
    const res = await fetch(`${env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/app-media/${path}`, {
      method: "POST",
      headers: { apikey: env.SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`, "Content-Type": "image/png", "x-upsert": "true" },
      body: new Uint8Array(body),
    });
    expect(res.ok).toBe(true);
  }
  copy = await import("../../scripts/ops/copy-storage-to-r2.mjs");
  r2 = await import("../../src/lib/r2");
});

describe("Supabase Storage の画像を R2 に複製する", () => {
  it("フォルダの下まで、同じ中身・種類で入る。2回目は全部飛ばす", async () => {
    const logs: string[] = [];
    const first = await copy.copyBucket({ bucket: "app-media", env: scriptEnv, log: (m: string) => logs.push(m) });
    expect(first.failed).toBe(0);
    expect(first.total).toBeGreaterThanOrEqual(3);
    for (const [path, body] of files) {
      const obj = await r2.getObject(r2.mediaKey("app-media", path));
      expect(obj, path).not.toBeNull();
      expect(obj!.contentType).toBe("image/png");
      expect(Buffer.from(await new Response(obj!.body).arrayBuffer())).toEqual(body);
    }
    const second = await copy.copyBucket({ bucket: "app-media", env: scriptEnv, log: () => {} });
    expect(second).toEqual({ total: first.total, copied: 0, skipped: first.total, failed: 0 });
  });

  it("--dry-run では R2 に書かない", async () => {
    const path = `${folder}/dry.png`;
    await fetch(`${env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/app-media/${path}`, {
      method: "POST",
      headers: { apikey: env.SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`, "Content-Type": "image/png", "x-upsert": "true" },
      body: new Uint8Array(Buffer.from("dry")),
    });
    const r = await copy.copyBucket({ bucket: "app-media", dryRun: true, env: scriptEnv, log: () => {} });
    expect(r.copied).toBe(1);
    expect(await r2.getObject(r2.mediaKey("app-media", path))).toBeNull();
  });

  it("日記の写真(diary-media)も、media/diary-media/ の下に入る", async () => {
    const path = `diary/${crypto.randomUUID()}/${crypto.randomUUID()}.jpg`;
    const body = Buffer.from("ffd8ffe0", "hex");
    const up = await fetch(`${env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/diary-media/${path}`, {
      method: "POST",
      headers: { apikey: env.SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`, "Content-Type": "image/jpeg", "x-upsert": "true" },
      body: new Uint8Array(body),
    });
    expect(up.ok).toBe(true);
    const r = await copy.copyBucket({ bucket: "diary-media", env: scriptEnv, log: () => {} });
    expect(r.failed).toBe(0);
    const obj = await r2.getObject(r2.mediaKey("diary-media", path));
    expect(obj).not.toBeNull();
    expect(obj!.contentType).toBe("image/jpeg");
    expect(Buffer.from(await new Response(obj!.body).arrayBuffer())).toEqual(body);
  });

  it("知らない置き場の名前は止める", async () => {
    await expect(copy.copyBucket({ bucket: "apk", env: scriptEnv, log: () => {} })).rejects.toThrow("--bucket");
  });
});
