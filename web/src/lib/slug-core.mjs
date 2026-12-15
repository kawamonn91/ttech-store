/** よくある語だけの部分(app・com など)は URL 用の名前に向かないので使わない */
const GENERIC_SEGMENTS = new Set(["app", "android", "mobile", "client", "www", "com", "co", "jp", "org", "net", "io"]);

/** パッケージ名の後ろの部分から、そのアプリらしい URL 用の名前の案を作る。使える部分が無ければ null */
export function slugFromPackage(packageName) {
  const parts = packageName.toLowerCase().split(".").filter(Boolean);
  for (let i = parts.length - 1; i >= 0; i--) {
    const seg = parts[i].replace(/_/g, "-").replace(/[^a-z0-9-]/g, "").replace(/^-+|-+$/g, "");
    if (seg.length >= 2 && !GENERIC_SEGMENTS.has(seg)) return seg.slice(0, 40);
  }
  return null;
}
