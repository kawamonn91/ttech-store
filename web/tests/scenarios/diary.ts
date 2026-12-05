import { randomUUID } from "node:crypto";

/**
 * 日記の呼び方を差し替えるための口。今は日記アプリが PostgREST を直接呼んでいる(postgrest)。
 * フェーズ3で Web の API に変わるので、シナリオ(tests/api/diary.test.ts)はこの口越しにだけ日記を操作する。
 * actor・viewer・author は人物の key(user1 など)。"anon" はログインなし。
 */
export interface DiaryDriver {
  timeline(viewer: string, limit?: number): Promise<{ id: string; user_id: string }[]>;
  createEntry(author: string, e: { id?: string; body: string; visibility: "private" | "friends" | "public"; mentioned_user_ids?: string[] }): Promise<string>;
  deleteEntry(author: string, id: string): Promise<number>;
  sendFriendRequest(from: string, toUserId: string): Promise<number>;
  respondFriendRequest(actor: string, friendshipId: string, accept: boolean): Promise<number>;
  /** actor から見た、相手との友達関係(申請中も含む) */
  friendships(actor: string): Promise<{ id: string; requester_id: string; addressee_id: string; status: string }[]>;
  block(actor: string, targetUserId: string): Promise<number>;
  unblock(actor: string, targetUserId: string): Promise<number>;
  report(actor: string, entryId: string, reason: string): Promise<number>;
  deleteMyAccount(actor: string): Promise<number>;
}

export interface DiaryDriverDeps {
  url: string;
  anonKey: string;
  /** 人物の Bearer トークン */
  token(persona: string): Promise<string>;
  userId(persona: string): string;
  /** Web の API の根元(api のドライバーで使う。例: http://127.0.0.1:3100) */
  apiBase?: string;
}

export function diaryDriver(deps: DiaryDriverDeps, name = process.env.DIARY_DRIVER ?? "postgrest"): DiaryDriver {
  if (name === "postgrest") return postgrestDiaryDriver(deps);
  if (name === "api") return apiDiaryDriver(deps);
  throw new Error(`未対応の DIARY_DRIVER: ${name}`);
}

/** 日記アプリ(DiaryRepository.kt)と同じ呼び方で PostgREST を直接呼ぶ */
export function postgrestDiaryDriver({ url, anonKey, token, userId }: DiaryDriverDeps): DiaryDriver {
  const rest = `${url.replace(/\/+$/, "")}/rest/v1`;

  async function req(actor: string, method: string, pathAndQuery: string, body?: unknown, prefer?: string): Promise<Response> {
    const headers: Record<string, string> = { apikey: anonKey, "Content-Type": "application/json" };
    headers.Authorization = `Bearer ${actor === "anon" ? anonKey : await token(actor)}`;
    if (prefer) headers.Prefer = prefer;
    return fetch(`${rest}/${pathAndQuery}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  }

  async function status(res: Response): Promise<number> {
    await res.arrayBuffer();
    return res.status;
  }

  return {
    async timeline(viewer, limit = 100) {
      const res = await req(viewer, "GET", `diary_entries?select=*&order=entry_date.desc,created_at.desc&limit=${limit}`);
      if (!res.ok) throw new Error(`timeline ${res.status}: ${await res.text()}`);
      return (await res.json()) as { id: string; user_id: string }[];
    },
    async createEntry(author, e) {
      const id = e.id ?? randomUUID();
      const res = await req(author, "POST", "diary_entries", {
        id, user_id: userId(author), body: e.body, visibility: e.visibility, mentioned_user_ids: e.mentioned_user_ids ?? [],
      });
      if (!res.ok) throw Object.assign(new Error(`createEntry ${res.status}: ${await res.text()}`), { status: res.status });
      return id;
    },
    async deleteEntry(author, id) {
      return status(await req(author, "DELETE", `diary_entries?id=eq.${id}`, undefined, "return=minimal"));
    },
    async sendFriendRequest(from, toUserId) {
      return status(await req(from, "POST", "diary_friendships", { requester_id: userId(from), addressee_id: toUserId }));
    },
    async respondFriendRequest(actor, friendshipId, accept) {
      // PostgREST は RLS で対象の行が0件でも 204 を返すので、更新できたかは件数で確かめる
      const res = await req(actor, "PATCH", `diary_friendships?id=eq.${friendshipId}`, { status: accept ? "accepted" : "declined" }, "return=representation");
      if (!res.ok) return status(res);
      const rows = (await res.json()) as unknown[];
      return rows.length > 0 ? res.status : 404;
    },
    async friendships(actor) {
      const me = userId(actor);
      const res = await req(actor, "GET", `diary_friendships?or=(requester_id.eq.${me},addressee_id.eq.${me})&order=created_at.desc&select=*`);
      if (!res.ok) throw new Error(`friendships ${res.status}`);
      return (await res.json()) as { id: string; requester_id: string; addressee_id: string; status: string }[];
    },
    async block(actor, targetUserId) {
      return status(await req(actor, "POST", "rpc/diary_block_user", { p_target: targetUserId }));
    },
    async unblock(actor, targetUserId) {
      return status(await req(actor, "DELETE", `diary_blocks?blocker_id=eq.${userId(actor)}&blocked_id=eq.${targetUserId}`, undefined, "return=minimal"));
    },
    async report(actor, entryId, reason) {
      return status(await req(actor, "POST", "rpc/diary_report_entry", { p_entry_id: entryId, p_reason: reason }));
    },
    async deleteMyAccount(actor) {
      return status(await req(actor, "POST", "rpc/diary_delete_my_account", {}));
    },
  };
}

/** 日記アプリの新しい版と同じく、Web の API(/api/v1/diary)を Bearer で呼ぶ */
export function apiDiaryDriver({ apiBase, token }: DiaryDriverDeps): DiaryDriver {
  if (!apiBase) throw new Error("api のドライバーには apiBase が要ります");
  const base = `${apiBase.replace(/\/+$/, "")}/api/v1/diary`;

  async function req(actor: string, method: string, pathAndQuery: string, body?: unknown): Promise<Response> {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (actor !== "anon") headers.Authorization = `Bearer ${await token(actor)}`;
    return fetch(`${base}/${pathAndQuery}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  }

  async function status(res: Response): Promise<number> {
    await res.arrayBuffer();
    return res.status;
  }

  return {
    async timeline(viewer, limit = 100) {
      const res = await req(viewer, "GET", `entries?scope=timeline&limit=${limit}`);
      // ログインなしは 401(PostgREST は 0件を返していた)。見える投稿が無いことに変わりはない
      if (viewer === "anon" && res.status === 401) return [];
      if (!res.ok) throw new Error(`timeline ${res.status}: ${await res.text()}`);
      return (await res.json()) as { id: string; user_id: string }[];
    },
    async createEntry(author, e) {
      const id = e.id ?? randomUUID();
      const res = await req(author, "POST", "entries", { id, body: e.body, visibility: e.visibility, mentioned_user_ids: e.mentioned_user_ids ?? [] });
      if (!res.ok) throw Object.assign(new Error(`createEntry ${res.status}: ${await res.text()}`), { status: res.status });
      await res.arrayBuffer();
      return id;
    },
    async deleteEntry(author, id) {
      return status(await req(author, "DELETE", `entries/${id}`));
    },
    async sendFriendRequest(from, toUserId) {
      return status(await req(from, "POST", "friendships", { addressee_id: toUserId }));
    },
    async respondFriendRequest(actor, friendshipId, accept) {
      const s = await status(await req(actor, "PATCH", `friendships/${friendshipId}`, { status: accept ? "accepted" : "declined" }));
      // PostgREST のドライバーにそろえる(更新できたら 200)
      return s === 204 ? 200 : s;
    },
    async friendships(actor) {
      const res = await req(actor, "GET", "friendships");
      if (!res.ok) throw new Error(`friendships ${res.status}`);
      return (await res.json()) as { id: string; requester_id: string; addressee_id: string; status: string }[];
    },
    async block(actor, targetUserId) {
      return status(await req(actor, "POST", "blocks", { user_id: targetUserId }));
    },
    async unblock(actor, targetUserId) {
      return status(await req(actor, "DELETE", `blocks/${targetUserId}`));
    },
    async report(actor, entryId, reason) {
      return status(await req(actor, "POST", "reports", { entry_id: entryId, reason }));
    },
    async deleteMyAccount(actor) {
      return status(await req(actor, "DELETE", "account"));
    },
  };
}
