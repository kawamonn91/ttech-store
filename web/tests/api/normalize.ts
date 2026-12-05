const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TS_OFFSET = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?\+00:00$/;
const TS_Z = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** 毎回変わる値を記号に置き換える(日時は形式ごとに別の記号。形式が変わったら気づけるように) */
export function normalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(normalize);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, normalize(v)]));
  }
  if (typeof value !== "string") return value;
  if (UUID.test(value)) return "<uuid>";
  if (TS_OFFSET.test(value)) return "<ts:+00:00>";
  if (TS_Z.test(value)) return "<ts:Z>";
  if (DATE.test(value)) return "<date>";
  let s = value;
  // 署名付き URL のクエリ(X-Amz-*)を消す
  if (/^https?:\/\//.test(s) && s.includes("X-Amz-")) {
    const u = new URL(s);
    for (const key of [...u.searchParams.keys()]) if (key.startsWith("X-Amz-")) u.searchParams.delete(key);
    s = u.toString();
  }
  // パスや URL の中の UUID も置き換える(アプリの ID を含むメディアの URL など)
  return s.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, "<uuid>");
}
