import { describe, expect, it } from "vitest";
import { beforeAll } from "vitest";
import { api, fixtures, resetFixtures } from "../support/http";
import { normalize } from "./normalize";

const PUBLIC = ["/api/v1/index", "/api/v1/home", "/api/v1/apps", "/api/v1/apps/fx-published", "/api/v1/categories"];
const ADMIN = [
  "/api/admin/overview", "/api/admin/apps", "/api/admin/releases", "/api/admin/users",
  "/api/admin/developers", "/api/admin/reports", "/api/admin/diary/entries", "/api/admin/audit", "/api/admin/private-apps",
];

beforeAll(async () => {
  await resetFixtures();
});

describe("応答の形(公開)", () => {
  it.each(PUBLIC)("%s", async (p) => {
    const r = await api(p);
    expect(r.status).toBe(200);
    expect(normalize(r.json)).toMatchSnapshot();
  });
});

describe("応答の形(管理)", () => {
  it.each(ADMIN)("%s", async (p) => {
    const r = await api(p, { persona: "admin" });
    expect(r.status).toBe(200);
    expect(normalize(r.json)).toMatchSnapshot();
  });

  it("/api/admin/users/[id]", async () => {
    const r = await api(`/api/admin/users/${fixtures().personas.user1.id}`, { persona: "admin" });
    expect(r.status).toBe(200);
    expect(normalize(r.json)).toMatchSnapshot();
  });
});
