import { writeFileSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { webRoot } from "../support/env";
import type { PersonaKey } from "../support/fixtures";
import { BASE_URL, credential, fixtures, resetFixtures } from "../support/http";
import { MATRIX, ROLES, type MatrixRow, type Role } from "./authz-matrix";

/** 権限の表の人物 → 実際の人物とログインの段階 */
const PERSONA: Record<Exclude<Role, "anon">, { key: PersonaKey; aal2?: boolean }> = {
  user: { key: "user1" },
  banned: { key: "banned" },
  dev: { key: "dev1" },
  otherDev: { key: "dev2" },
  admin: { key: "admin" },
  adminAal1: { key: "adminTotp" },
  adminAal2: { key: "adminTotp", aal2: true },
};

let png: Buffer | null = null;
async function iconPng(): Promise<Buffer> {
  png ??= await sharp({ create: { width: 512, height: 512, channels: 4, background: { r: 30, g: 120, b: 200, alpha: 1 } } }).png().toBuffer();
  return png;
}

async function call(row: MatrixRow, role: Role): Promise<number> {
  const fx = fixtures();
  const headers: Record<string, string> = {};
  if (role !== "anon") {
    const p = PERSONA[role];
    const value = await credential(p.key, row.via, p.aal2, { fresh: row.freshLogin }).catch((e: Error) => {
      throw new Error(`${role}(${p.key}) が ${row.via} でログインできません: ${e.message}`);
    });
    if (row.via === "bearer") headers.Authorization = `Bearer ${value}`;
    else headers.Cookie = value;
  }
  let body: BodyInit | undefined;
  if (row.form === "icon") {
    const form = new FormData();
    form.set("kind", "icon");
    form.set("file", new Blob([new Uint8Array(await iconPng())], { type: "image/png" }), "icon.png");
    body = form;
  } else if (row.form === "rawPng") {
    body = new Uint8Array(await iconPng());
    headers["Content-Type"] = "image/png";
  } else if (row.body) {
    body = JSON.stringify(row.body(fx));
    headers["Content-Type"] = "application/json";
  }
  const res = await fetch(`${BASE_URL}${row.path(fx)}`, { method: row.method, headers, body, redirect: "manual" });
  await res.arrayBuffer();
  return res.status;
}

const RECORD = process.env.RECORD_MATRIX === "1";
/** 前の行がデータを変えたか(変えていたら、次の行の前に作り直す) */
let dirty = false;
const recorded: Record<string, Partial<Record<Role, number>>> = {};

afterAll(() => {
  if (!RECORD) return;
  writeFileSync(path.join(webRoot, "tests", ".matrix-recorded.json"), JSON.stringify(recorded, null, 2));
});

describe.each(MATRIX)("$key", (row) => {
  // データが変わる行と、その次の行は、前の行の影響を受けないよう作り直してから、表の順に全員で呼ぶ
  // (作り直しはテストの時間の上限に含めないよう、準備の段階で行う)
  beforeAll(async () => {
    if (row.destructive || dirty) await resetFixtures();
    dirty = !!row.destructive;
  });

  it("人物ごとの HTTP ステータス", { timeout: 300_000 }, async () => {
    const actual: Partial<Record<Role, number>> = {};
    for (const role of ROLES) {
      if (row.resetEach && role !== ROLES[0]) await resetFixtures();
      actual[role] = await call(row, role);
    }
    if (RECORD) {
      recorded[row.key] = actual;
      return;
    }
    expect(actual).toEqual(row.expect);
  });
});
