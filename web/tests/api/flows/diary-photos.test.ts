import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { beforeAll, describe, expect, it } from "vitest";
import { readLocalEnv } from "../../support/env";
import type { Fixtures, PersonaKey } from "../../support/fixtures";
import { BASE_URL, credential, resetFixtures } from "../../support/http";
import { normalize } from "../normalize";

// 日記の写真の API(/api/v1/diary/photos)。置き場はログイン中の人のフォルダに決まり、見えるのは投稿が見える人だけ。
const env = readLocalEnv();
for (const k of ["R2_ACCOUNT_ID", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "R2_BUCKET", "R2_ENDPOINT"]) process.env[k] = env[k];

let PNG: Uint8Array<ArrayBuffer>;
let JPG: Uint8Array<ArrayBuffer>;
let fx: Fixtures;
let r2: typeof import("../../../src/lib/r2");
const base = `${BASE_URL}/api/v1/diary`;

async function as(p: PersonaKey | "anon", method: string, path: string, init: { body?: BodyInit; type?: string } = {}) {
  const headers: Record<string, string> = {};
  if (p !== "anon") headers.Authorization = `Bearer ${await credential(p, "bearer")}`;
  if (init.type) headers["Content-Type"] = init.type;
  return fetch(`${base}/${path}`, { method, headers, body: init.body });
}

async function upload(p: PersonaKey, entryId: string, body: BodyInit = PNG, type = "image/png") {
  return as(p, "POST", `photos?entry_id=${entryId}`, { body, type });
}

beforeAll(async () => {
  PNG = new Uint8Array(await sharp({ create: { width: 2, height: 2, channels: 3, background: { r: 255, g: 0, b: 0 } } }).png().toBuffer());
  JPG = new Uint8Array(await sharp({ create: { width: 2, height: 2, channels: 3, background: { r: 0, g: 128, b: 255 } } }).jpeg().toBuffer());
  fx = await resetFixtures();
  r2 = await import("../../../src/lib/r2");
});

describe("日記の写真", () => {
  let photoPath = "";

  beforeAll(async () => {
    const entryId = randomUUID();
    const res = await upload("user1", entryId);
    expect(res.status).toBe(201);
    photoPath = ((await res.json()) as { path: string }).path;
    expect(photoPath).toBe(`diary/${fx.personas.user1.id}/${entryId}.png`);
    const post = await as("user1", "POST", "entries", {
      body: JSON.stringify({ id: entryId, body: "写真つき", visibility: "friends", photo_path: photoPath }),
      type: "application/json",
    });
    expect(post.status).toBe(201);
  });

  it("R2 の diary-media に置かれる（再エンコード済み PNG で EXIF 無し）", async () => {
    const obj = await r2.getObject(r2.mediaKey("diary-media", photoPath));
    expect(obj).not.toBeNull();
    const saved = Buffer.from(await new Response(obj!.body).arrayBuffer());
    const meta = await sharp(saved).metadata();
    expect(meta.format).toBe("png");
    expect(meta.exif).toBeUndefined();
  });

  it.each([
    ["user1", 200],
    ["user2", 200],
    ["user4", 404],
    ["anon", 401],
  ] as const)("%s が見ると %i", async (p, status) => {
    const res = await as(p, "GET", `photos/${photoPath}`);
    expect(res.status).toBe(status);
    if (status === 200) {
      expect(res.headers.get("content-type")).toBe("image/png");
      const meta = await sharp(Buffer.from(await res.arrayBuffer())).metadata();
      expect(meta.format).toBe("png");
    } else await res.arrayBuffer();
  });

  it("他人のフォルダを指しても、置き場はログイン中の人のフォルダになる", async () => {
    const entryId = randomUUID();
    const res = await as("user4", "POST", `photos?entry_id=${entryId}&path=diary/${fx.personas.user1.id}/${entryId}.png`, { body: JPG, type: "image/jpeg" });
    expect(res.status).toBe(201);
    expect(((await res.json()) as { path: string }).path).toBe(`diary/${fx.personas.user4.id}/${entryId}.jpg`);
  });

  it("他人のフォルダの写真を、自分の投稿に付けることはできない", async () => {
    const res = await as("user4", "POST", "entries", {
      body: JSON.stringify({ id: randomUUID(), body: "なりすまし", visibility: "public", photo_path: photoPath }),
      type: "application/json",
    });
    expect(res.status).toBe(400);
    await res.arrayBuffer();
  });

  it("10MB を超える写真・GIF・中身が画像でないもの・entry_id が UUID でないものは 400", async () => {
    const big = Buffer.alloc(10 * 1024 * 1024 + 1, 0);
    big.set(PNG);
    for (const res of [
      await upload("user1", randomUUID(), big),
      await upload("user1", randomUUID(), Buffer.from("GIF89a"), "image/gif"),
      await upload("user1", randomUUID(), Buffer.from("not an image"), "image/png"),
      await upload("user1", "not-a-uuid"),
    ]) {
      expect(res.status).toBe(400);
      await res.arrayBuffer();
    }
  });

  it("ログインなしは上げられない(401)", async () => {
    const res = await as("anon", "POST", `photos?entry_id=${randomUUID()}`, { body: PNG, type: "image/png" });
    expect(res.status).toBe(401);
    await res.arrayBuffer();
  });

  it("おかしなパスは 404", async () => {
    for (const p of ["photos/diary/..%2F..%2Fetc/passwd", "photos/diary/x.png", `photos/diary/${fx.personas.user1.id}/a.gif`]) {
      const res = await as("user1", "GET", p);
      expect(res.status).toBe(404);
      await res.arrayBuffer();
    }
  });

  it("消せないアカウント(アプリのある開発者・管理者)は、写真に触らずに断る", async () => {
    const res = await upload("dev1", randomUUID());
    const path = ((await res.json()) as { path: string }).path;
    const dev = await as("dev1", "DELETE", "account");
    expect(dev.status).toBe(409);
    expect(((await dev.json()) as { error: string }).error).toContain("アプリ");
    expect(await r2.getObject(r2.mediaKey("diary-media", path))).not.toBeNull();
    const adm = await as("admin", "DELETE", "account");
    expect(adm.status).toBe(400);
    await adm.arrayBuffer();
  });

  it("アカウントを消すと、R2 の写真も消える", async () => {
    const entryId = randomUUID();
    const res = await upload("user3", entryId);
    const path = ((await res.json()) as { path: string }).path;
    expect(await r2.getObject(r2.mediaKey("diary-media", path))).not.toBeNull();
    const del = await as("user3", "DELETE", "account");
    expect(del.status).toBe(204);
    expect(await r2.getObject(r2.mediaKey("diary-media", path))).toBeNull();
  });
});

// PostgREST の結果と同じだったときに記録したスナップショットと比べる(フェーズ6 で PostgREST を外した)
describe("応答の形が PostgREST と同じ", () => {
  it("GET entries?scope=timeline の1行 = PostgREST の select=* の1行", async () => {
    fx = await resetFixtures(); // 作り直すと人物の ID も変わるので、fx も入れ替える
    const id = randomUUID();
    const post = await as("user1", "POST", "entries", { body: JSON.stringify({ id, body: "形の比べ", visibility: "public", mentioned_user_ids: [fx.personas.user3.id] }), type: "application/json" });
    expect(post.status).toBe(201);
    const ours = ((await (await as("user1", "GET", "entries?scope=timeline")).json()) as { id: string }[]).find((r) => r.id === id);
    expect(normalize(ours)).toMatchSnapshot();
  });

  it("GET friendships の行 = PostgREST の行", async () => {
    const ours = await (await as("user1", "GET", "friendships")).json();
    expect(normalize(ours)).toMatchSnapshot();
  });
});
