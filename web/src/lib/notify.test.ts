import { describe, expect, it, vi } from "vitest";
import { installFakeDb } from "./testing/fake-db";

vi.mock("./db", async (original) => (await import("./testing/fake-db")).fakeDbModule(await original()));
import { clip, developerApplicationMail, diaryReportMail, loadNotification, reviewReportMail } from "./notify";

describe("clip", () => {
  it("長い文字列は切って … を付ける", () => {
    expect(clip("あ".repeat(600), 500)).toHaveLength(501);
    expect(clip("あ".repeat(600), 500).endsWith("…")).toBe(true);
  });
  it("制御文字を除き、改行は残す", () => {
    expect(clip("a\u0000b\u0007c\nd")).toBe("abc\nd");
  });
  it("文字列でなければ空", () => {
    expect(clip(null)).toBe("");
    expect(clip(123)).toBe("");
  });
});

describe("メールの文面", () => {
  it("日記の報告: 理由を日本語にし、控えの本文を含める。件名には利用者の入力を入れない", () => {
    const mail = diaryReportMail({
      id: "r1",
      reason: "harassment",
      detail: "しつこい",
      entryBody: "ひどい投稿\n\n<script>alert(1)</script>",
      reporterName: "花子",
      reportedName: "太郎",
      createdAt: "2026-09-25T00:00:00Z",
    });
    expect(mail.subject).toBe("[ひとこと日記] 投稿が報告されました(嫌がらせ・暴言)");
    expect(mail.text).toContain("しつこい");
    expect(mail.text).toContain("ひどい投稿");
    expect(mail.text).toContain("花子");
    expect(mail.text).toContain("太郎");
    // テキストメールなので、HTMLとして解釈されることはない
    expect(mail.text).toContain("<script>alert(1)</script>");
  });

  it("日記の報告: 詳細・本文が無くても崩れない", () => {
    const mail = diaryReportMail({
      id: "r1", reason: "unknown-reason", detail: null, entryBody: null, reporterName: "a", reportedName: "b", createdAt: "x",
    });
    expect(mail.subject).toContain("unknown-reason");
    expect(mail.text).toContain("(なし)");
    expect(mail.text).toContain("(本文なし)");
  });

  it("レビュー通報: アプリ名・評価・本文が入る", () => {
    const mail = reviewReportMail({
      id: 1, reason: "誹謗中傷", reviewBody: "最悪", rating: 1, appName: "家計簿", authorName: "A", reporterName: "B", createdAt: "x",
    });
    expect(mail.subject).toContain("家計簿");
    expect(mail.text).toContain("最悪");
    expect(mail.text).toContain("評価: 1");
  });

  it("開発者申請: 連絡先が入る", () => {
    const mail = developerApplicationMail({ userId: "u", name: "山田", contactEmail: "y@example.com", website: null, createdAt: "x" });
    expect(mail.subject).toContain("山田");
    expect(mail.text).toContain("y@example.com");
    expect(mail.text).toContain("(なし)");
  });

  it("件名が極端に長くならない(アプリ名・開発者名は40文字まで)", () => {
    const long = "あ".repeat(200);
    const review = reviewReportMail({ id: 1, reason: "r", reviewBody: "", rating: 1, appName: long, authorName: "a", reporterName: "b", createdAt: "x" });
    const dev = developerApplicationMail({ userId: "u", name: long, contactEmail: "e", website: null, createdAt: "x" });
    expect(review.subject.length).toBeLessThan(80);
    expect(dev.subject.length).toBeLessThan(80);
  });
});

/** テーブルごとに固定の行を返す最小のSupabaseクライアント */
/** 表ごとの読み取り結果を決めた偽物の DB にする */
function fakeTables(tables: Record<string, unknown>): void {
  installFakeDb({ results: Object.fromEntries(Object.entries(tables).map(([t, rows]) => [`${t}.select`, rows])) });
}

describe("loadNotification", () => {
  it("日記の報告: 報告者・対象者の表示名を引いてメールにする", async () => {
    fakeTables({
      diary_reports: { id: "r1", reason: "spam", detail: null, entry_body: "宣伝です", reporter_id: "u1", reported_user_id: "u2", created_at: "t" },
      profiles: [{ id: "u1", display_name: "花子" }, { id: "u2", display_name: "太郎" }],
    });
    const mail = await loadNotification("diary_report", "r1");
    expect(mail?.text).toContain("花子");
    expect(mail?.text).toContain("太郎");
    expect(mail?.text).toContain("宣伝です");
  });

  it("報告された人が削除済み(null)でも作れる", async () => {
    fakeTables({
      diary_reports: { id: "r1", reason: "spam", detail: null, entry_body: "x", reporter_id: "u1", reported_user_id: null, created_at: "t" },
      profiles: [{ id: "u1", display_name: "花子" }],
    });
    expect((await loadNotification("diary_report", "r1"))?.text).toContain("報告された人: (不明)");
  });

  it("対象が無ければ null", async () => {
    expect(await (fakeTables({ diary_reports: null }), loadNotification("diary_report", "nope"))).toBeNull();
    expect(await (fakeTables({ review_reports: null }), loadNotification("review_report", "1"))).toBeNull();
    expect(await (fakeTables({ developers: null }), loadNotification("developer_application", "u"))).toBeNull();
  });

  it("レビュー通報: 入れ子のレビュー・アプリを読める", async () => {
    fakeTables({
      review_reports: { id: 5, reason: "不適切", reporter_id: "u1", created_at: "t", review: { body: "ひどい", rating: 2, user_id: "u2", app: { name: "メモ帳" } } },
      profiles: [{ id: "u1", display_name: "B" }, { id: "u2", display_name: "A" }],
    });
    const mail = await loadNotification("review_report", "5");
    expect(mail?.subject).toContain("メモ帳");
    expect(mail?.text).toContain("ひどい");
    expect(mail?.text).toContain("レビューの投稿者: A");
  });

  it("開発者申請", async () => {
    fakeTables({
      developers: { user_id: "u", name: "山田", contact_email: "y@example.com", website: "https://y.example.com", created_at: "t" },
    });
    expect((await loadNotification("developer_application", "u"))?.text).toContain("https://y.example.com");
  });
});
