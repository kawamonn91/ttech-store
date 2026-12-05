import { beforeAll, describe, expect, it } from "vitest";
import { readLocalEnv } from "../support/env";

// src/lib/r2.ts のサーバーからの読み書きを、global-setup が立てた偽の R2(59000 番)で確かめる。
const env = readLocalEnv();
for (const k of ["R2_ACCOUNT_ID", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "R2_BUCKET", "R2_ENDPOINT"]) process.env[k] = env[k];

let r2: typeof import("../../src/lib/r2");
beforeAll(async () => {
  r2 = await import("../../src/lib/r2");
});

async function readAll(stream: ReadableStream<Uint8Array>): Promise<Buffer> {
  return Buffer.from(await new Response(stream).arrayBuffer());
}

describe("R2 の読み書き(サーバーから直接)", () => {
  const prefix = `media/app-media/r2-test-${Date.now()}/`;

  it("mediaKey は置き場ごとの接頭辞をつける", () => {
    expect(r2.mediaKey("app-media", "a/icon-1.png")).toBe("media/app-media/a/icon-1.png");
    expect(r2.mediaKey("diary-media", "u/p.jpg")).toBe("media/diary-media/u/p.jpg");
  });

  it("putObject → getObject で同じ中身・種類・大きさ", async () => {
    const body = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
    await r2.putObject(`${prefix}icon 1.png`, body, "image/png");
    const got = await r2.getObject(`${prefix}icon 1.png`);
    expect(got).not.toBeNull();
    expect(got!.contentType).toBe("image/png");
    expect(got!.size).toBe(body.length);
    expect(await readAll(got!.body)).toEqual(body);
  });

  it("listKeys で接頭辞の下のキーが見つかる", async () => {
    await r2.putObject(`${prefix}sub/shot.png`, Buffer.from("x"), "image/png");
    const keys = await r2.listKeys(prefix);
    expect(keys.sort()).toEqual([`${prefix}icon 1.png`, `${prefix}sub/shot.png`]);
    expect(await r2.listKeys(`${prefix}nothing/`)).toEqual([]);
  });

  it("deleteObject で消え、無いキーの getObject は null", async () => {
    await r2.deleteObject(`${prefix}sub/shot.png`);
    expect(await r2.getObject(`${prefix}sub/shot.png`)).toBeNull();
    expect(await r2.listKeys(`${prefix}sub/`)).toEqual([]);
  });
});
