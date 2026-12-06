import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { webRoot } from "../../support/env";
import { api, fixtures, resetFixtures } from "../../support/http";

/**
 * 運営への通知(フェーズ5)。テストの Web はメールを送らず、MAIL_SINK_FILE に1通ずつ貯める(write-local-env.mjs)。
 * ほかのテストのメールも同じファイルに入るので、種類と ID で見分ける。
 */
const SINK = path.join(webRoot, "tests", ".mail-sink.jsonl");

interface SinkMail { to: string; subject: string; text: string; kind?: string; id?: string }

function mails(): SinkMail[] {
  if (!existsSync(SINK)) return [];
  return readFileSync(SINK, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as SinkMail);
}

const count = (kind: string, id: string) => mails().filter((m) => m.kind === kind && m.id === id).length;

beforeAll(async () => {
  await resetFixtures();
});

describe("運営への通知", () => {
  it("日記の通報が入ると、その通報の ID で運営に1通届く。同じ投稿の2回目の通報では届かない", async () => {
    const fx = fixtures();
    const detail = `通知のテスト ${Date.now()}`;
    const report = () => api("/api/v1/diary/reports", { method: "POST", persona: "user3", via: "bearer", body: { entry_id: fx.diary.user1PublicEntryId, reason: "spam", detail } });
    expect((await report()).status).toBe(204);

    // 詳細の文はこのテストだけのものなので、それで自分の通報のメールを探す
    const sent = mails().filter((m) => m.kind === "diary_report" && m.text.includes(detail));
    expect(sent).toHaveLength(1);
    const mail = sent[0];
    const reportId = mail.id!;
    expect(mail.to).toBe("(admin)");
    expect(mail.text).toContain(detail);

    expect((await report()).status).toBe(204);
    expect(count("diary_report", reportId)).toBe(1);
  });

  it("開発者の登録で、その人の ID で運営に1通届く", async () => {
    const user = fixtures().personas.user4;
    const res = await api("/api/developer/register", { method: "POST", persona: "user4", via: "cookie", body: { name: "通知の確認", acceptTerms: true } });
    expect(res.status).toBe(200);
    expect(count("developer_registered", user.id)).toBe(1);
  });
});
