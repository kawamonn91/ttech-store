import { createServer, type IncomingMessage } from "node:http";

/**
 * テスト用の偽の R2(S3 互換の最小限のサーバー)。メモリに保存し、署名は確かめない。
 * 対応: PUT(複製を含む)・GET・HEAD・DELETE・ListObjectsV2。
 */
export interface FakeR2 {
  stop(): Promise<void>;
  objects: Map<string, { body: Buffer; contentType: string }>;
}

function readBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

/** "/<bucket>/<key>" → "<bucket>/<key>"(% エンコードを戻す) */
function objectId(pathname: string): string {
  return pathname.replace(/^\/+/, "").split("/").map(decodeURIComponent).join("/");
}

function escapeXml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export function startFakeR2(port = 59000): Promise<FakeR2> {
  const objects = new Map<string, { body: Buffer; contentType: string }>();
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const id = objectId(url.pathname);
    const [bucket, ...rest] = id.split("/");
    const key = rest.join("/");
    try {
      if (req.method === "GET" && !key && url.searchParams.get("list-type") === "2") {
        const prefix = url.searchParams.get("prefix") ?? "";
        const items = [...objects]
          .filter(([k]) => k.startsWith(`${bucket}/${prefix}`))
          .map(([k, v]) => `<Contents><Key>${escapeXml(k.slice(bucket.length + 1))}</Key><Size>${v.body.length}</Size></Contents>`);
        res.writeHead(200, { "Content-Type": "application/xml" });
        res.end(`<?xml version="1.0" encoding="UTF-8"?><ListBucketResult><Name>${escapeXml(bucket)}</Name>${items.join("")}</ListBucketResult>`);
        return;
      }
      if (req.method === "PUT") {
        const copySource = req.headers["x-amz-copy-source"];
        if (typeof copySource === "string") {
          const from = objectId(copySource);
          const src = objects.get(from);
          await readBody(req);
          if (!src) { res.writeHead(404); res.end(); return; }
          objects.set(id, { body: Buffer.from(src.body), contentType: src.contentType });
          res.writeHead(200, { "Content-Type": "application/xml" });
          res.end("<CopyObjectResult></CopyObjectResult>");
          return;
        }
        const body = await readBody(req);
        objects.set(id, { body, contentType: req.headers["content-type"] ?? "application/octet-stream" });
        res.writeHead(200);
        res.end();
        return;
      }
      const obj = objects.get(id);
      if (req.method === "GET" || req.method === "HEAD") {
        if (!obj) { res.writeHead(404); res.end(); return; }
        res.writeHead(200, { "Content-Type": obj.contentType, "Content-Length": String(obj.body.length) });
        res.end(req.method === "GET" ? obj.body : undefined);
        return;
      }
      if (req.method === "DELETE") {
        objects.delete(id);
        res.writeHead(204);
        res.end();
        return;
      }
      res.writeHead(405);
      res.end();
    } catch {
      res.writeHead(500);
      res.end();
    }
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () =>
      resolve({ objects, stop: () => new Promise<void>((r) => server.close(() => r())) }),
    );
  });
}
