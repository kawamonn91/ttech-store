import { env } from "./env";

const MUTATING = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/**
 * Cookie 認証の更新系 API に対する CSRF 検証。
 * SameSite=Lax では同一サイトの別サブドメイン（例: storage.kawamonn.com → store.kawamonn.com）からの
 * フォーム送信や fetch を防げないため、ブラウザが送る Sec-Fetch-Site / Origin を厳密に検証する。
 *
 * - GET/HEAD/OPTIONS は対象外
 * - Authorization: Bearer を使うネイティブアプリ呼び出しは対象外
 * - Cookie を持たないリクエスト（Webhook 等）は対象外
 */
export function isCsrfRejected(request: { method: string; headers: Headers; url: string }): boolean {
  if (!MUTATING.has(request.method.toUpperCase())) return false;
  const auth = request.headers.get("authorization");
  if (auth && /^Bearer\s+/i.test(auth)) return false;
  if (!request.headers.get("cookie")) return false;

  const secFetchSite = request.headers.get("sec-fetch-site")?.trim().toLowerCase();
  if (secFetchSite && secFetchSite !== "same-origin" && secFetchSite !== "none") {
    return true;
  }

  const origin = request.headers.get("origin")?.trim();
  if (origin) {
    const allowed = allowedOrigins(request.headers, request.url);
    if (!allowed.has(origin)) return true;
  }

  return false;
}

function allowedOrigins(headers: Headers, requestUrl: string): Set<string> {
  const out = new Set<string>();
  try {
    out.add(new URL(env.siteUrl()).origin);
  } catch {
    // siteUrl が不正でも host / requestUrl で検証を続ける
  }
  let urlProto = "https:";
  try {
    const parsed = new URL(requestUrl);
    out.add(parsed.origin);
    urlProto = parsed.protocol;
  } catch {
    // 無視
  }
  const host = (headers.get("x-forwarded-host") ?? headers.get("host"))?.split(",")[0]?.trim();
  const protoRaw = headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
  const proto = protoRaw === "http" || protoRaw === "https" ? `${protoRaw}:` : urlProto;
  if (host && /^[a-z0-9.-]+(?::\d+)?$/i.test(host)) {
    out.add(`${proto}//${host}`);
  }
  return out;
}
