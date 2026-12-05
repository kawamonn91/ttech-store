import type { DbUser } from "../db";
import { fakeSupabase } from "./fake-supabase";

/**
 * 単体テスト用の、Kysely の DB の偽物(fake-supabase.ts の Kysely 版)。
 *
 * 使い方(テストファイルの先頭で):
 *   vi.mock("./db", async (original) => (await import("./testing/fake-db")).fakeDbModule(await original()));
 *   const fake = installFakeDb({ results: { "apps.select": { id: "a1" }, "apps.update": () => { throw pgError("23505") } } });
 *
 * - どんなメソッドチェーンも受け付け、最後の execute / executeTakeFirst / executeTakeFirstOrThrow の時点で、
 *   `results["テーブル.操作"]`(操作: select / insert / update / delete)を返す。関数ならその戻り値、
 *   投げればそのまま例外になる。値は「行の配列」か「1行」で書く(execute は配列に、executeTakeFirst は先頭の1行にそろえる)。
 * - 生の SQL(sql`...`)は `sql` の関数に、SQL の文字列(値は $1, $2 …)と値を渡して呼び、戻り値を rows にする。
 * - 呼ばれた内容は `calls` に残るので、「どの表に何を書いたか」を確かめられる。
 * - SQL の中身(条件や RLS)は確かめられない。それは API テスト(tests/api/)で確かめる。
 */
export interface FakeDbCall {
  table: string;
  op: "select" | "insert" | "update" | "delete" | "sql";
  /** set / values に渡したもの。sql のときは値の配列 */
  payload: unknown;
  /** チェーンに現れたメソッド名と引数(例: ["where", ["id", "=", "x"]]) */
  chain: [string, unknown[]][];
  /** sql のときの SQL の文字列 */
  text?: string;
  /** どの入口から呼ばれたか */
  role: "anon" | "user" | "service";
  user?: DbUser;
}

type ResultSpec = unknown | ((call: FakeDbCall) => unknown);

export interface FakeDbOptions {
  results?: Record<string, ResultSpec>;
  sql?: (text: string, values: unknown[], call: FakeDbCall) => unknown;
}

/** pg のエラーの形(code つき)を作る。例: pgError("23505") は一意制約の違反 */
export function pgError(code: string, message = `pg error ${code}`): Error & { code: string } {
  return Object.assign(new Error(message), { code });
}

const OPS: Record<string, FakeDbCall["op"]> = { selectFrom: "select", insertInto: "insert", updateTable: "update", deleteFrom: "delete" };
const DEFAULT_WRITE: Record<string, unknown> = {
  insert: [{ insertId: undefined, numInsertedOrUpdatedRows: BigInt(1) }],
  update: [{ numUpdatedRows: BigInt(1) }],
  delete: [{ numDeletedRows: BigInt(1) }],
};

export function fakeDb(options: FakeDbOptions = {}) {
  const calls: FakeDbCall[] = [];

  function result(call: FakeDbCall): unknown {
    const spec = options.results?.[`${call.table}.${call.op}`];
    if (spec === undefined) return DEFAULT_WRITE[call.op] ?? [];
    return typeof spec === "function" ? (spec as (c: FakeDbCall) => unknown)(call) : spec;
  }

  function builder(call: FakeDbCall): unknown {
    const proxy: unknown = new Proxy(function () {}, {
      get(_t, prop) {
        if (prop === "then") return undefined;
        if (prop === "execute" || prop === "executeTakeFirst" || prop === "executeTakeFirstOrThrow") {
          return async () => {
            calls.push(call);
            const r = result(call);
            const rows = Array.isArray(r) ? r : r == null ? [] : [r];
            if (prop === "execute") return rows;
            if (prop === "executeTakeFirstOrThrow" && rows[0] === undefined) throw new Error(`no result: ${call.table}.${call.op}`);
            return rows[0];
          };
        }
        return (...args: unknown[]) => {
          if (prop === "set" || prop === "values") call.payload = args[0];
          call.chain.push([String(prop), args]);
          return proxy;
        };
      },
    });
    return proxy;
  }

  function trx(role: FakeDbCall["role"], user?: DbUser): unknown {
    return new Proxy(
      {},
      {
        get(_t, prop) {
          if (prop === "then") return undefined;
          const op = OPS[String(prop)];
          if (op) return (table: string) => builder({ table: table.split(" ")[0], op, payload: undefined, chain: [], role, user });
          return () => trx(role, user);
        },
        has: (_t, prop) => String(prop) in OPS,
      },
    );
  }

  /** sql`...`。テンプレートの値は $1, $2 … にして記録する */
  function sql(strings: TemplateStringsArray, ...values: unknown[]) {
    const text = strings.reduce((acc, s, i) => acc + s + (i < values.length ? `$${i + 1}` : ""), "");
    const fragment = {
      text,
      values,
      as: () => fragment,
      execute: async (t: { __role?: FakeDbCall["role"] }) => {
        void t;
        const call: FakeDbCall = { table: "sql", op: "sql", payload: values, chain: [], text, role: current.role, user: current.user };
        calls.push(call);
        const rows = options.sql?.(text, values, call) ?? [];
        return { rows: Array.isArray(rows) ? rows : [rows] };
      },
    };
    return fragment;
  }
  // sql.ref・sql.lit・sql.join などは、値として使われるだけなので何かを返せばよい
  const sqlProxy = new Proxy(sql, { get: (target, prop) => (prop in target ? Reflect.get(target, prop) : () => ({ as: () => ({}) })) });

  const current: { role: FakeDbCall["role"]; user?: DbUser } = { role: "service" };
  async function run<T>(role: FakeDbCall["role"], user: DbUser | undefined, fn: (t: never) => Promise<T>): Promise<T> {
    current.role = role;
    current.user = user;
    return fn(trx(role, user) as never);
  }

  return {
    calls,
    /** 指定した表・操作の呼び出し */
    callsTo(table: string, op?: FakeDbCall["op"]) {
      return calls.filter((c) => c.table === table && (!op || c.op === op));
    },
    /** 生の SQL の呼び出し(文字列に text を含むもの) */
    sqlCalls(text?: string) {
      return calls.filter((c) => c.op === "sql" && (!text || c.text?.includes(text)));
    },
    module: {
      asAnon: <T>(fn: (t: never) => Promise<T>) => run("anon", undefined, fn),
      asUser: <T>(user: DbUser, fn: (t: never) => Promise<T>) => run("user", user, fn),
      asService: <T>(fn: (t: never) => Promise<T>) => run("service", undefined, fn),
      sql: sqlProxy,
    },
  };
}

export type FakeDb = ReturnType<typeof fakeDb>;

const holder = globalThis as unknown as { __fakeDb?: FakeDb };

/** このテストで使う偽物の DB を差し替える(beforeEach などで呼ぶ) */
export function installFakeDb(options: FakeDbOptions = {}): FakeDb {
  holder.__fakeDb = fakeDb(options);
  return holder.__fakeDb;
}

function active(): FakeDb {
  holder.__fakeDb ??= fakeDb();
  return holder.__fakeDb;
}

/** vi.mock("./db") の中身。DB を使わない道具(isUuid など)は本物をそのまま使う */
export function fakeDbModule(original: Record<string, unknown>) {
  return {
    ...original,
    asAnon: (fn: (t: never) => Promise<unknown>) => active().module.asAnon(fn),
    asUser: (user: DbUser, fn: (t: never) => Promise<unknown>) => active().module.asUser(user, fn),
    asService: (fn: (t: never) => Promise<unknown>) => active().module.asService(fn),
    sql: new Proxy(() => {}, {
      apply: (_t, _this, args: [TemplateStringsArray, ...unknown[]]) => active().module.sql(...args),
      get: (_t, prop) => Reflect.get(active().module.sql, prop),
    }),
  };
}

// ---------------------------------------------------------------- 書き換え前のテストの移し替え用

/** supabase-js の頃の結果の書き方({ data, error, count })。error は pg のエラーとして投げる */
export type LegacySpec = { data?: unknown; error?: { message: string; code?: string } | null; count?: number | null } | ((c: FakeDbCall) => LegacySpec);

export function fromLegacy(spec: LegacySpec) {
  return (call: FakeDbCall): unknown => {
    const r = typeof spec === "function" ? spec(call) : spec;
    if (typeof r === "function") return undefined;
    if (r?.error) throw pgError(r.error.code ?? "XX000", r.error.message);
    if (r && r.count !== undefined && r.count !== null && !("data" in r)) return { count: r.count };
    return r?.data ?? undefined;
  };
}

/** 件数の問い合わせか(select に式の関数を渡している) */
export function isCountQuery(c: FakeDbCall): boolean {
  return c.chain.some(([m, a]) => m === "select" && typeof a[0] === "function");
}

const supabaseHolder = globalThis as unknown as { __fakeSupabaseClient?: unknown };

/**
 * DB は fake-db、Auth と Storage は fake-supabase で記録する。results は supabase-js の頃の書き方のまま。
 * テストファイルで serviceClient を差し替えて使う:
 *   vi.mock("./supabase", async (o) => ({ ...(await o<typeof import("./supabase")>()), serviceClient: () => legacySupabaseClient() }));
 */
export function fakeLegacy(options: { results?: Record<string, LegacySpec> } & Record<string, unknown> = {}) {
  const { results, ...rest } = options;
  const supabase = fakeSupabase(rest as Parameters<typeof fakeSupabase>[0]);
  supabaseHolder.__fakeSupabaseClient = supabase.client;
  // RPC(sql`select * from public.f(p_a => ${x}, ...)`)は、関数名と引数を rpcCalls に記録し、rpc の結果を返す
  const rpc = (rest.rpc ?? {}) as Record<string, LegacySpec>;
  const rpcCalls: { fn: string; args: Record<string, unknown> }[] = [];
  const db = installFakeDb({
    results: Object.fromEntries(Object.entries(results ?? {}).map(([k, v]) => [k, fromLegacy(v)])),
    sql: (text, values, call) => {
      const fn = text.match(/public\.(\w+)\(/)?.[1];
      if (!fn) return [];
      const args = Object.fromEntries([...text.matchAll(/(p_\w+) => \$(\d+)/g)].map(([, name, i]) => [name, values[Number(i) - 1]]));
      rpcCalls.push({ fn, args });
      const r = fromLegacy(rpc[fn] ?? { data: [] })(call);
      return Array.isArray(r) ? r : r == null ? [] : [r];
    },
  });
  return { db, callsTo: db.callsTo, rpcCalls, authCalls: supabase.authCalls, storageCalls: supabase.storageCalls, client: supabase.client };
}

export function legacySupabaseClient(): never {
  return supabaseHolder.__fakeSupabaseClient as never;
}
