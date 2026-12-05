import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startFakeR2, type FakeR2 } from "./fake-r2";

// global-setup が 59000 番で動かしているので、ここでは別の番号で立てる
const PORT = 59001;
const base = `http://127.0.0.1:${PORT}/bkt`;
let r2: FakeR2;

beforeAll(async () => { r2 = await startFakeR2(PORT); });
afterAll(async () => { await r2.stop(); });

describe("偽の R2", () => {
  it("PUT・GET・HEAD", async () => {
    expect((await fetch(`${base}/a/b%20c.txt?X-Amz-Signature=x`, { method: "PUT", body: "hello", headers: { "Content-Type": "text/plain" } })).status).toBe(200);
    const get = await fetch(`${base}/a/b%20c.txt`);
    expect(get.status).toBe(200);
    expect(get.headers.get("content-type")).toBe("text/plain");
    expect(await get.text()).toBe("hello");
    const head = await fetch(`${base}/a/b%20c.txt`, { method: "HEAD" });
    expect(head.headers.get("content-length")).toBe("5");
    expect((await fetch(`${base}/none`)).status).toBe(404);
  });

  it("複製(x-amz-copy-source)", async () => {
    expect((await fetch(`${base}/copy.txt`, { method: "PUT", headers: { "x-amz-copy-source": "/bkt/a/b%20c.txt" } })).status).toBe(200);
    expect(await (await fetch(`${base}/copy.txt`)).text()).toBe("hello");
    expect((await fetch(`${base}/copy2.txt`, { method: "PUT", headers: { "x-amz-copy-source": "/bkt/missing" } })).status).toBe(404);
  });

  it("一覧(ListObjectsV2)", async () => {
    const xml = await (await fetch(`${base}?list-type=2&prefix=a/`)).text();
    expect(xml).toContain("<Key>a/b c.txt</Key>");
    expect(xml).toContain("<Size>5</Size>");
    expect(xml).not.toContain("copy.txt");
  });

  it("DELETE", async () => {
    expect((await fetch(`${base}/copy.txt`, { method: "DELETE" })).status).toBe(204);
    expect((await fetch(`${base}/copy.txt`)).status).toBe(404);
  });
});
