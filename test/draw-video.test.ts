import { exports } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { contrast, DEFAULT_VIDEO, drawVideoSchema, paletteOf, palettesFor, parseVideoStyle, VIDEO_MODELS, videoTheme, type DrawVideoStyle } from "../src/shared/drawvideo";
import { DB, resetDb } from "./helpers";

describe("colours of the winner video", () => {
  it("keeps every writing readable, whatever two colours the customer picks", () => {
    const some = ["#000000", "#ffffff", "#808080", "#ff0000", "#ffff00", "#00ff00", "#0000ff", "#6947c1", "#fbf6ef", "#7a1531", "#ffc83d", "#123456"];
    for (const primary of some)
      for (const bg of some) {
        const t = videoTheme({ model: "cards", palette: "custom", primary, bg });
        expect(contrast(t.text, t.bg), `${primary}/${bg} text`).toBeGreaterThan(4.4);
        for (const f of t.flood) expect(contrast(t.on, f), `${primary}/${bg} winner page`).toBeGreaterThan(3.9);
        t.tiles.forEach((c, i) => expect(contrast(t.tileText[i], c), `${primary}/${bg} tile ${i}`).toBeGreaterThan(4.2));
        expect(contrast(t.accent[0], t.bg), `${primary}/${bg} number`).toBeGreaterThan(3.1);
        for (const c of [...t.tiles, ...t.flood, ...t.accent, t.muted, t.dim, t.soft]) expect(c).toMatch(/^#[0-9a-f]{6}$/);
      }
  });
  it("the ready palettes are readable too, and «جدار الأسماء» does not offer the same colours twice", () => {
    for (const model of VIDEO_MODELS)
      for (const palette of palettesFor(model)) {
        const t = videoTheme({ ...DEFAULT_VIDEO, model, palette });
        expect(contrast(t.text, t.bg)).toBeGreaterThan(4.4);
        expect(contrast(t.muted, t.bg)).toBeGreaterThan(4);
        for (const f of t.flood) expect(contrast(t.on, f)).toBeGreaterThan(4);
      }
    expect(palettesFor("wall")).not.toContain("original");
    expect(paletteOf({ ...DEFAULT_VIDEO, model: "wall" })).toBe("sea");
  });
  it("falls back to today's look for anything unreadable", () => {
    for (const x of [null, "x", {}, { ...DEFAULT_VIDEO, primary: "red" }, { ...DEFAULT_VIDEO, model: "zoom" }]) expect(parseVideoStyle(x)).toEqual(DEFAULT_VIDEO);
    expect(DEFAULT_VIDEO.model).toBe("reel");
    expect(drawVideoSchema.safeParse({ ...DEFAULT_VIDEO, bg: "url(x)" }).success).toBe(false);
  });
});

describe("saving the choice", () => {
  const BASE = "https://hsn.example.workers.dev";
  const SELF = (exports as any).default as { fetch: (r: Request) => Promise<Response> };
  type H = Record<string, string>;
  const call = async (path: string, h: H = {}, method = "GET", body?: unknown) => {
    const r = await SELF.fetch(new Request(BASE + path, { method, headers: { "Content-Type": "application/json", ...h }, body: body === undefined ? undefined : JSON.stringify(body) }));
    return { status: r.status, json: await r.json<any>().catch(() => null) };
  };
  const login = async (username: string, password: string): Promise<H> => ({ Authorization: `Bearer ${(await call("/api/auth/login", {}, "POST", { username, password, client: "app" })).json.token}` });
  let A: H, B: H, tA = 0;
  beforeEach(async () => {
    await resetDb();
    await call("/api/auth/setup", {}, "POST", { setup_token: "test_setup_token_123456", username: "admin", password: "a-very-strong-password" });
    const owner = await login("admin", "a-very-strong-password");
    tA = (await call("/api/owner/tenants", owner, "POST", { name: "متجر أ", username: "shop_a", password: "another-strong-password" })).json.id;
    await call("/api/owner/tenants", owner, "POST", { name: "متجر ب", username: "shop_b", password: "another-strong-password" });
    A = await login("shop_a", "another-strong-password");
    B = await login("shop_b", "another-strong-password");
  });
  const mine: DrawVideoStyle = { model: "wall", palette: "custom", primary: "#aa3300", bg: "#fff8ee" };

  it("belongs to one customer: the other one keeps the original", async () => {
    expect((await call("/api/draws/video-style", A)).json).toEqual(DEFAULT_VIDEO);
    expect((await call("/api/draws/video-style", A, "PUT", mine)).status).toBe(200);
    expect((await call("/api/draws/video-style", A)).json).toEqual(mine);
    expect((await call("/api/draws/video-style", B)).json).toEqual(DEFAULT_VIDEO);
    expect((await call("/api/draws/video-style")).status).toBe(401);
    expect((await call("/api/draws/video-style", A, "PUT", { ...mine, bg: "javascript:1" })).status).toBe(422);
    expect((await call("/api/draws/video-style", A)).json).toEqual(mine);
  });

  it("a draw carries its owner's choice, and its names stay with its owner", async () => {
    await call("/api/draws/video-style", A, "PUT", mine);
    const now = Date.now();
    const c = await DB.prepare("INSERT INTO campaigns (tenant_id, name, type, status, created_at, updated_at) VALUES (?, 'x', 'comment', 'active', ?, ?) RETURNING id").bind(tA, now, now).first<{ id: number }>();
    const d = await DB.prepare("INSERT INTO draws (tenant_id, campaign_id, name, source_type, media_id, winners_count, created_at, updated_at) VALUES (?, ?, 'سحب', 'media', 'm1', 1, ?, ?) RETURNING id").bind(tA, c!.id, now, now).first<{ id: number }>();
    await DB.batch(Array.from({ length: 450 }, (_, i) => DB.prepare("INSERT INTO draw_entries (draw_id, comment_id, author_id, author_username, text, created_time, source) VALUES (?, ?, ?, ?, 'تم', ?, 'comment')").bind(d!.id, `c${i}`, `p${i % 440}`, `user${i % 440}`, now)));
    const page = await call(`/api/draws/${d!.id}`, A);
    expect(page.json.video).toEqual(mine);
    expect(page.json.preview.unique_people).toBe(440);
    expect(page.json.preview.names).toHaveLength(400);
    const names = await call(`/api/draws/${d!.id}/names`, A);
    expect(new Set(names.json.names).size).toBe(440); // each person once
    expect((await call(`/api/draws/${d!.id}/names`, B)).status).toBe(404);
  });
});
