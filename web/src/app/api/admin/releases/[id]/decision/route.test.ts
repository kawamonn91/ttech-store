import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";

let auth: unknown;
let release: unknown;
let releaseUpdateResult: { error: { message: string } | null };
let appUpdateResult: { error: { message: string } | null };
const releaseUpdate = vi.fn();
const appUpdate = vi.fn();
const sendMailToMock = vi.fn();

vi.mock("@/lib/admin", () => ({ requireAdmin: async () => auth }));
vi.mock("@/lib/mail", async (original) => {
  const actual = await original<typeof import("@/lib/mail")>();
  return { ...actual, sendMailTo: (...args: unknown[]) => sendMailToMock(...args) };
});
vi.mock("@/lib/db", async (original) => (await import("@/lib/testing/fake-db")).fakeDbModule(await original()));
import { pgError, installFakeDb } from "@/lib/testing/fake-db";

import { POST } from "./route";

const REL_ID = "11111111-1111-4111-8111-111111111111";

const call = (body: unknown, id = REL_ID) =>
  POST(new Request("http://localhost/api", { method: "POST", body: JSON.stringify(body) }), {
    params: Promise.resolve({ id }),
  });

beforeEach(() => {
  releaseUpdate.mockReset();
  appUpdate.mockReset();
  sendMailToMock.mockReset();
  auth = { admin: { id: "admin-1", email: "a@example.com" } };
  release = {
    id: REL_ID,
    status: "scanned",
    app_id: "app-1",
    version_name: "1.0.0",
    version_code: 1,
    apps: { status: "draft", name: "Test App", package_name: "com.example.test", developer_id: "dev-1" },
  };
  releaseUpdateResult = { error: null };
  appUpdateResult = { error: null };
  // 書き込みの結果は {error} の形のまま。error があれば pg のエラーとして投げる
  const write = (spy: typeof releaseUpdate, result: () => { error: { message: string } | null }) => (call: { payload: unknown }) => {
    spy(call.payload);
    const { error } = result();
    if (error) throw pgError("P0001", error.message);
    return undefined;
  };
  installFakeDb({
    results: {
      "app_releases.select": () => release ?? undefined,
      "app_releases.update": write(releaseUpdate, () => releaseUpdateResult),
      "apps.update": write(appUpdate, () => appUpdateResult),
    },
  });
});

describe("POST /api/admin/releases/:id/decision", () => {
  it("管理者でなければ何もせず認証エラーを返す", async () => {
    auth = { response: NextResponse.json({ error: "管理者としてログインしてください" }, { status: 401 }) };
    expect((await call({ action: "publish" })).status).toBe(401);
    expect(releaseUpdate).not.toHaveBeenCalled();
  });

  it("不正な ID や action は 400", async () => {
    expect((await call({ action: "publish" }, "not-a-uuid")).status).toBe(400);
    expect((await call({ action: "delete-everything" })).status).toBe(400);
    expect(releaseUpdate).not.toHaveBeenCalled();
  });

  it("検査済み(scanned)のリリースを公開し、承認者を記録する。まだ非公開のアプリも合わせて公開する", async () => {
    expect((await call({ action: "publish" })).status).toBe(200);
    expect(releaseUpdate).toHaveBeenCalledWith({ status: "published", reviewed_by: "admin-1" });
    expect(appUpdate).toHaveBeenCalledWith({ status: "published" });
  });

  it("アプリが既に公開中または停止中なら、アプリ側の更新は呼ばない", async () => {
    release = { id: "rel-1", status: "scanned", app_id: "app-1", apps: { status: "published" } };
    expect((await call({ action: "publish" })).status).toBe(200);
    expect(appUpdate).not.toHaveBeenCalled();

    release = { id: "rel-1", status: "scanned", app_id: "app-1", apps: { status: "suspended" } };
    expect((await call({ action: "publish" })).status).toBe(200);
    expect(appUpdate).not.toHaveBeenCalled();
  });

  it("検査待ち(uploaded)・却下済みのリリースは公開できない(409)", async () => {
    for (const status of ["uploaded", "rejected", "published"]) {
      release = { id: "rel-1", status, app_id: "app-1", apps: { status: "draft" } };
      expect((await call({ action: "publish" })).status).toBe(409);
    }
    expect(releaseUpdate).not.toHaveBeenCalled();
  });

  it("DBトリガー(署名鍵の不一致など)の拒否は 422 でメッセージをそのまま返す", async () => {
    releaseUpdateResult = { error: { message: "署名鍵が既存のアプリと一致しません" } };
    const res = await call({ action: "publish" });
    expect(res.status).toBe(422);
    expect(await res.json()).toEqual({ error: "署名鍵が既存のアプリと一致しません" });
    expect(appUpdate).not.toHaveBeenCalled();
  });

  it("アプリ側の更新が失敗したら 422 で返す", async () => {
    appUpdateResult = { error: { message: "boom" } };
    const res = await call({ action: "publish" });
    expect(res.status).toBe(422);
  });

  it("公開中のリリースは先に公開停止しないと却下できない", async () => {
    release = { id: "rel-1", status: "published", app_id: "app-1", apps: { status: "published" } };
    expect((await call({ action: "reject" })).status).toBe(409);
  });

  it("手動承認・却下時に開発者へメール通知を送り、送信失敗でも 200 を返す", async () => {
    installFakeDb({
      results: {
        "app_releases.select": () => release ?? undefined,
        "app_releases.update": () => undefined,
        "apps.update": () => undefined,
        "developers.select": () => ({ contact_email: "dev@example.com" }),
      },
    });
    expect((await call({ action: "publish" })).status).toBe(200);
    expect(sendMailToMock).toHaveBeenCalledTimes(1);
    expect(sendMailToMock.mock.calls[0][0]).toBe("dev@example.com");

    sendMailToMock.mockRejectedValueOnce(new Error("smtp down"));
    expect((await call({ action: "reject" })).status).toBe(200);
    expect(sendMailToMock).toHaveBeenCalledTimes(2);
  });

  it("却下時はアプリ側を更新しない", async () => {
    release = { id: "rel-1", status: "scanned", app_id: "app-1", apps: { status: "draft" } };
    expect((await call({ action: "reject" })).status).toBe(200);
    expect(appUpdate).not.toHaveBeenCalled();
  });

  it("公開停止は公開中のリリースだけ。非公開(approved)に戻す", async () => {
    release = { id: "rel-1", status: "published", app_id: "app-1", apps: { status: "published" } };
    expect((await call({ action: "unpublish" })).status).toBe(200);
    expect(releaseUpdate).toHaveBeenCalledWith({ status: "approved" });
    expect(appUpdate).not.toHaveBeenCalled();

    release = { id: "rel-1", status: "scanned", app_id: "app-1", apps: { status: "draft" } };
    expect((await call({ action: "unpublish" })).status).toBe(409);
  });

  it("存在しないリリースは 404", async () => {
    release = null;
    expect((await call({ action: "publish" })).status).toBe(404);
  });
});
