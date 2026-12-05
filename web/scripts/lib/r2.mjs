// CLIスクリプトから R2 へ直接アップロードする。管理コンソールと違い、スクリプトは R2 の秘密鍵を
// 直接持っているので、署名付きURLを経由せず、その場で署名して PUT する。

import { AwsClient } from "aws4fetch";
import { Agent, fetch as ufetch } from "undici";
import { need } from "./cli-env.mjs";

export class R2 {
  /**
   * @param {Record<string, string | undefined>} env R2_ACCOUNT_ID・R2_ACCESS_KEY_ID・R2_SECRET_ACCESS_KEY・R2_BUCKET を含む
   *   (R2_ENDPOINT があればそちらにつなぐ。手元のテストの偽の R2 など。src/lib/r2.ts と同じ)
   * @param {{ expiresSeconds?: number, noTimeout?: boolean }} options noTimeout: 大きいファイル用に、転送の時間制限を外す
   */
  constructor(env, { expiresSeconds = 300, noTimeout = false } = {}) {
    this.client = new AwsClient({
      accessKeyId: need(env, "R2_ACCESS_KEY_ID"),
      secretAccessKey: need(env, "R2_SECRET_ACCESS_KEY"),
      service: "s3",
      region: "auto",
    });
    const endpoint = env.R2_ENDPOINT?.replace(/\/+$/, "") || `https://${need(env, "R2_ACCOUNT_ID")}.r2.cloudflarestorage.com`;
    this.base = `${endpoint}/${need(env, "R2_BUCKET")}`;
    this.expiresSeconds = expiresSeconds;
    // VPN/ゼロトラストクライアントの影響で IPv6 経路がタイムアウトすることがあるため、
    // R2 向けの通信だけ IPv4 接続に固定する(詳細: web/src/lib/r2.ts の同様のコメント)
    this.agent = new Agent({ connect: { family: 4 }, ...(noTimeout ? { headersTimeout: 0, bodyTimeout: 0 } : {}) });
  }

  url(key) {
    return new URL(`${this.base}/${key.split("/").map(encodeURIComponent).join("/")}`);
  }

  async signed(method, key) {
    const url = this.url(key);
    url.searchParams.set("X-Amz-Expires", String(this.expiresSeconds));
    return (await this.client.sign(url.toString(), { method, aws: { signQuery: true } })).url;
  }

  /** contentType を渡すと、その種類で置く(画像など。配る側がその種類で返す) */
  async put(key, bytes, contentType) {
    const res = await ufetch(await this.signed("PUT", key), {
      method: "PUT",
      body: bytes,
      headers: contentType ? { "Content-Type": contentType } : undefined,
      dispatcher: this.agent,
    });
    if (!res.ok) throw new Error(`R2 PUT failed: ${res.status} ${await res.text()}`);
  }

  /** 大きさを返す。無ければ null */
  async head(key) {
    const res = await ufetch(await this.signed("HEAD", key), { method: "HEAD", dispatcher: this.agent });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`R2 HEAD failed: ${res.status}`);
    return { size: Number(res.headers.get("content-length") ?? 0) };
  }

  /** 消す。無くてもエラーにしない */
  async delete(key) {
    const res = await ufetch(await this.signed("DELETE", key), { method: "DELETE", dispatcher: this.agent });
    if (!res.ok && res.status !== 404) throw new Error(`R2 DELETE failed: ${res.status}`);
  }
}

/** アプリの画像の R2 のキー(DB のパスの前に置き場の接頭辞をつける。src/lib/r2.ts の mediaKey と同じ) */
export function mediaKey(bucket, path) {
  return `media/${bucket}/${path}`;
}
