import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { renderTemplate } from "../src/shared/template";
import { VARIABLE_CHIPS } from "../src/web/lib/variables";
import { LOCKED_PAGES, planWith } from "../src/web/lib/locked";
import { agoText as fmtAgo } from "../src/web/lib/ago";
import { me } from "../src/web/lib/me";
import { clearAllDrafts, clearDraft, readDraft, writeDraft } from "../src/web/lib/wizardDraft";

const MIN = 60_000;

describe("automation drafts kept on the device", () => {
  const store: Record<string, string> = {};
  beforeEach(() => {
    for (const k of Object.keys(store)) delete store[k];
    // Object.keys(localStorage) lists the saved keys, as in a browser; the methods stay out of that list.
    const ls = store as any;
    for (const [n, f] of Object.entries({ getItem: (k: string) => store[k] ?? null, setItem: (k: string, v: string) => void (store[k] = v), removeItem: (k: string) => void delete store[k] }))
      Object.defineProperty(ls, n, { value: f, enumerable: false, configurable: true });
    (globalThis as any).localStorage = ls;
    me.username = "shop_a";
  });
  afterEach(() => {
    delete (globalThis as any).localStorage;
    me.username = "";
  });
  const draft = { form: { x: 1 }, mode: "quick", step: 2, savedId: null, base: null };

  it("comes back for the same login only", () => {
    writeDraft(null, draft);
    expect(readDraft(null)).toMatchObject({ form: { x: 1 }, step: 2 });
    me.username = "shop_b";
    expect(readDraft(null)).toBeNull();
    me.username = "";
    expect(readDraft(null)).toBeNull();
  });
  it("is dropped when the automation was changed elsewhere, or after a week", () => {
    writeDraft(5, { ...draft, base: 100 });
    expect(readDraft(5, 100)).not.toBeNull();
    expect(readDraft(5, 200)).toBeNull();
    expect(readDraft(5, 100)).toBeNull();
    writeDraft(null, draft);
    const k = Object.keys(store)[0];
    store[k] = JSON.stringify({ ...draft, at: Date.now() - 8 * 86_400_000 });
    expect(readDraft(null)).toBeNull();
  });
  it("is cleared by saving and by signing out", () => {
    writeDraft(null, draft);
    clearDraft(null);
    expect(readDraft(null)).toBeNull();
    writeDraft(null, draft);
    writeDraft(5, draft);
    store["other"] = "1";
    clearAllDrafts();
    expect(Object.keys(store)).toEqual(["other"]);
  });
});

describe("template buttons, locked sections and times", () => {
  it("every template button inserts a code the messages fill in", () => {
    const vars = { username: "sara", account_username: "shop", account_link: "https://x.y", content_url: "https://z", first_name: "سارة" };
    for (const v of VARIABLE_CHIPS) expect(renderTemplate(v.code, vars)).toBe((vars as any)[v.key]);
    expect(renderTemplate(VARIABLE_CHIPS[0].code, {})).toBe("يا غالي");
  });
  it("a locked section names the cheapest plan that has it", () => {
    const plan = (id: string, price_amount: number | null, store: boolean) => ({ id, price_amount, limits: { store } }) as any;
    const plans = [plan("max", 179, true), plan("big", 300, true), plan("pro", 99, false), plan("hidden", null, true)];
    expect(planWith(plans, LOCKED_PAGES["/store"].has)?.id).toBe("max");
    expect(planWith([plan("pro", 99, false)], LOCKED_PAGES["/store"].has)).toBeNull();
  });
  it("says how long ago", () => {
    const now = Date.UTC(2026, 11, 28, 12);
    expect(fmtAgo(now - 20_000, now)).toBe("الآن");
    expect(fmtAgo(now - 10 * MIN, now)).toBe("قبل 10 دقائق");
    expect(fmtAgo(now - 120 * MIN, now)).toBe("قبل ساعتين");
    expect(fmtAgo(now - 25 * 60 * MIN, now)).toBe("أمس");
    expect(fmtAgo(now - 20 * 1440 * MIN, now)).not.toContain("قبل");
    expect(fmtAgo(null, now)).toBe("—");
  });
});
