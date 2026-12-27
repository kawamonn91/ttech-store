import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { PersonaKey } from "../support/fixtures";
import { api, BASE_URL, credential, fixtures, localAuthDriver, resetFixtures } from "../support/http";
import { diaryDriver, type DiaryDriver } from "../scenarios/diary";

/**
 * 日記の公開範囲などのシナリオ。人物の関係(fixtures): user1 と user2 は友達、user1 は user5 をブロック、
 * user3・user4 は誰とも友達でない。日記アプリと同じく Web の API で操作する。
 */
const id = (p: string) => fixtures().personas[p as PersonaKey].id;

describe("日記(api)", () => {
  let d: DiaryDriver;

  beforeAll(() => {
    d = diaryDriver({ token: (p) => credential(p as PersonaKey, "bearer"), userId: id, apiBase: BASE_URL });
  });

  describe("公開範囲(D-1〜D-6)", () => {
    const ids: Record<string, string> = {};
    const seen = async (viewer: string) => {
      const rows = await d.timeline(viewer);
      return Object.entries(ids)
        .filter(([, v]) => rows.some((r) => r.id === v))
        .map(([k]) => k)
        .sort();
    };

    beforeAll(async () => {
      await resetFixtures();
      ids.private = await d.createEntry("user1", {
        body: "自分だけ",
        visibility: "private",
      });
      ids.friends = await d.createEntry("user1", {
        body: "友達だけ",
        visibility: "friends",
      });
      ids.public = await d.createEntry("user1", {
        body: "全員",
        visibility: "public",
      });
      ids.mention = await d.createEntry("user1", {
        body: "友達だけ+メンション",
        visibility: "friends",
        mentioned_user_ids: [id("user3")],
      });
    });

    it("D-1 本人には4件すべて", async () => {
      expect(await seen("user1")).toEqual(["friends", "mention", "private", "public"]);
    });
    it("D-2 友達には friends・public・メンションつき", async () => {
      expect(await seen("user2")).toEqual(["friends", "mention", "public"]);
    });
    it("D-3 メンションされた人には public とメンションつき", async () => {
      expect(await seen("user3")).toEqual(["mention", "public"]);
    });
    it("D-4 他人には public だけ", async () => {
      expect(await seen("user4")).toEqual(["public"]);
    });
    it("D-5 ブロックされた人には0件", async () => {
      expect(await seen("user5")).toEqual([]);
    });
    it("D-6 ログインなしは0件", async () => {
      expect(await seen("anon")).toEqual([]);
    });
  });

  describe("友達・ブロック・通報・削除(D-7〜D-13)", () => {
    beforeEach(async () => {
      await resetFixtures();
    });

    it("D-7 申請者は自分で承認できず、相手は承認でき、承認後は friends が見える", async () => {
      const friendsEntry = await d.createEntry("user3", {
        body: "user3 の友達だけ",
        visibility: "friends",
      });
      expect(await d.sendFriendRequest("user3", id("user4"))).toBe(201);
      const f = (await d.friendships("user3")).find((x) => x.addressee_id === id("user4"))!;
      expect(f.status).toBe("pending");
      expect(await d.respondFriendRequest("user3", f.id, true)).toBeGreaterThanOrEqual(400);
      expect((await d.timeline("user4")).some((e) => e.id === friendsEntry)).toBe(false);
      expect(await d.respondFriendRequest("user4", f.id, true)).toBe(200);
      expect((await d.timeline("user4")).some((e) => e.id === friendsEntry)).toBe(true);
    });

    it("D-8 ブロックで友達関係が消え、互いに見えなくなる。解除後は public だけ見える", async () => {
      const pub = await d.createEntry("user2", {
        body: "user2 の公開",
        visibility: "public",
      });
      const fr = await d.createEntry("user2", {
        body: "user2 の友達だけ",
        visibility: "friends",
      });
      expect(await d.block("user1", id("user2"))).toBeLessThan(300);
      expect((await d.friendships("user1")).some((x) => [x.requester_id, x.addressee_id].includes(id("user2")))).toBe(false);
      const seenBy1 = (await d.timeline("user1")).map((e) => e.id);
      expect(seenBy1).not.toContain(pub);
      expect((await d.timeline("user2")).some((e) => e.id === fixtures().diary.user1PublicEntryId)).toBe(false);
      expect(await d.unblock("user1", id("user2"))).toBeLessThan(300);
      const after = (await d.timeline("user1")).map((e) => e.id);
      expect(after).toContain(pub);
      expect(after).not.toContain(fr);
    });

    it("D-9 ブロックされている人からの友達申請は失敗する", async () => {
      expect(await d.sendFriendRequest("user5", id("user1"))).toBeGreaterThanOrEqual(400);
    });

    it("D-10 通報: 見える投稿は成功、自分の投稿・見えない投稿は失敗", async () => {
      const fx = fixtures();
      expect(await d.report("user3", fx.diary.user1PublicEntryId, "spam")).toBeLessThan(300);
      expect(await d.report("user1", fx.diary.user1PublicEntryId, "spam")).toBeGreaterThanOrEqual(400);
      const priv = await d.createEntry("user1", {
        body: "自分だけ",
        visibility: "private",
      });
      expect(await d.report("user2", priv, "spam")).toBeGreaterThanOrEqual(400);
    });

    it("D-11 自分の投稿は消せるが、他人の投稿は消えない", async () => {
      const mine = await d.createEntry("user1", {
        body: "消す",
        visibility: "public",
      });
      const keep = await d.createEntry("user1", {
        body: "残る",
        visibility: "public",
      });
      expect(await d.deleteEntry("user1", mine)).toBeLessThan(300);
      await d.deleteEntry("user2", keep);
      const rows = (await d.timeline("user1")).map((e) => e.id);
      expect(rows).not.toContain(mine);
      expect(rows).toContain(keep);
    });

    it("D-12 アカウント削除: 一般ユーザーは消せて投稿も消える。開発者・管理者は消せない", async () => {
      const entry = await d.createEntry("user4", {
        body: "消える",
        visibility: "public",
      });
      expect(await d.deleteMyAccount("user4")).toBeLessThan(300);
      expect((await d.timeline("user1")).some((e) => e.id === entry)).toBe(false);
      await expect(localAuthDriver().bearer(fixtures().personas.user4)).rejects.toThrow();
      expect(await d.deleteMyAccount("dev1")).toBeGreaterThanOrEqual(400);
      expect(await d.deleteMyAccount("admin")).toBeGreaterThanOrEqual(400);
    });

    it("D-13 BAN された人は、今持っているトークンでも投稿できない", async () => {
      const err = await d.createEntry("banned", { body: "BAN 中の投稿", visibility: "public" }).catch((e) => e);
      expect(err).toBeInstanceOf(Error);
      expect((err as { status: number }).status).toBeGreaterThanOrEqual(400);
    });

    it("D-14 他人の友達関係は削除できず DB 行が維持される", async () => {
      const fx = fixtures();
      const res = await api(`/api/v1/diary/friendships/${fx.diary.user1User2FriendshipId}`, {
        method: "DELETE",
        persona: "user3",
        via: "bearer",
      });
      expect([204, 403, 404]).toContain(res.status);
      const list = await d.friendships("user1");
      expect(list.some((f) => f.id === fx.diary.user1User2FriendshipId)).toBe(true);
    });

    it("D-15 他人の投稿 ID を指定した PUT /api/v1/diary/entries では元の投稿が上書きされない", async () => {
      const fx = fixtures();
      const putRes = await api("/api/v1/diary/entries", {
        method: "PUT",
        persona: "user3",
        via: "bearer",
        body: [{ id: fx.diary.user1PublicEntryId, entry_date: "2026-01-01", body: "改ざん", visibility: "public" }],
      });
      expect(putRes.status).toBeLessThan(500);
      const tl = await api("/api/v1/diary/entries?scope=timeline", { persona: "user1", via: "bearer" });
      expect(tl.status).toBe(200);
      const rows = (tl.json?.items ?? tl.json ?? []) as Array<{ id: string; body?: string }>;
      const target = rows.find((e) => e.id === fx.diary.user1PublicEntryId);
      expect(target).toBeTruthy();
      expect(target?.body).not.toBe("改ざん");
    });
  });
});
