import { beforeEach, describe, expect, it, vi } from "vitest";

let serverClientArgs: { url: string; options: { cookieOptions?: { name?: string } } } | null = null;

vi.mock("@supabase/ssr", () => ({
  createServerClient: (url: string, _key: string, options: { cookieOptions?: { name?: string } }) => {
    serverClientArgs = { url, options };
    return {};
  },
}));
vi.mock("next/headers", () => ({ cookies: async () => ({ getAll: () => [], set: () => {} }) }));

import { sessionClient } from "./supabase";

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://proj.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon");
});

describe("sessionClient", () => {
  it("サーバーが内部の URL に直接つなぐときも、Cookie の名前はブラウザと同じ(公開の URL から作る)", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://store.example.com");
    vi.stubEnv("INTERNAL_SUPABASE_URL", "http://127.0.0.1:8000");
    await sessionClient();
    expect(serverClientArgs?.url).toBe("http://127.0.0.1:8000");
    expect(serverClientArgs?.options.cookieOptions?.name).toBe("sb-store-auth-token");
  });

  it("内部の URL が無ければ公開の URL につなぎ、名前も同じ", async () => {
    vi.stubEnv("INTERNAL_SUPABASE_URL", "");
    await sessionClient();
    expect(serverClientArgs?.url).toBe("https://proj.supabase.co");
    expect(serverClientArgs?.options.cookieOptions?.name).toBe("sb-proj-auth-token");
  });
});
