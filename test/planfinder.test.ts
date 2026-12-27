import { describe, expect, it } from "vitest";
import { nearestStep, recommendPlan, stepsFor, type FinderInput, type FinderPlan } from "../src/shared/planfinder";
import { OWNER_LIMITS, type PlanLimits } from "../src/shared/plans";

const off = Object.fromEntries(Object.keys(OWNER_LIMITS).map((k) => [k, false])) as unknown as PlanLimits;
const plan = (id: string, price: number | null, l: Partial<PlanLimits>, free = false): FinderPlan => ({
  id,
  name: id,
  price_amount: price,
  price_currency: "SAR",
  free,
  limits: { ...off, events: ["comment"], active_campaigns: 1, monthly_messages: 50, draws_per_month: 0, staff: 0, ...l },
});
// The live plans (limits as on the site), listed out of price order on purpose.
const PLANS = [
  plan("pro", 179, { active_campaigns: null, monthly_messages: 15000, draws_per_month: null, staff: 3, events: ["comment", "story_reply", "story_mention"], dm_menu: true, wheel: true, store: true, scheduling: true, facebook: true, whatsapp: true }),
  plan("free", null, {}, true),
  plan("basic", 39, { active_campaigns: 5, monthly_messages: 500, draws_per_month: 3, dm_menu: true }),
  plan("adv", 99, { active_campaigns: null, monthly_messages: 5000, draws_per_month: 10, staff: 1, events: ["comment", "story_reply", "story_mention"], dm_menu: true, wheel: true }),
];
const rates = {} as any;
const ask = (x: Partial<FinderInput>) => recommendPlan(PLANS, rates, { needs: ["comments"], messages: 50, campaigns: 1, draws: 1, staff: 1, ...x })!;

describe("«وش الباقة المناسبة لك؟»", () => {
  it("suggests the free plan when it covers everything", () => {
    const r = ask({});
    expect(r.plan.id).toBe("free");
    expect(r.reasons).toEqual([]);
    expect(r.next?.id).toBe("basic");
  });

  it("goes up only as far as needed, and says why", () => {
    expect(ask({ messages: 300 }).plan.id).toBe("basic");
    expect(ask({ needs: ["comments", "draws"], draws: 2 }).plan.id).toBe("basic");
    const r = ask({ needs: ["comments", "draws"], draws: 4, messages: 400 });
    expect(r.plan.id).toBe("adv");
    expect(r.reasons).toContain("4 سحوبات في الشهر");
    expect(ask({ campaigns: 6 }).plan.id).toBe("adv"); // basic allows 5 at once
    expect(ask({ needs: ["story"] }).plan.id).toBe("adv");
    expect(ask({ needs: ["wheel"] }).plan.id).toBe("adv");
  });

  it("features only the top plan has: store, scheduling, Facebook, WhatsApp, more staff", () => {
    for (const n of ["store", "scheduling", "facebook", "whatsapp"] as const) expect(ask({ needs: ["comments", n] }).plan.id).toBe("pro");
    expect(ask({ needs: ["staff"], staff: 1 }).plan.id).toBe("adv");
    expect(ask({ needs: ["staff"], staff: 2 }).plan.id).toBe("pro");
    const r = ask({ needs: ["comments", "store", "whatsapp"], messages: 9000 });
    expect(r).toMatchObject({ needsTopup: false, used: 9000, cap: 15000 });
    expect(r.next).toBeNull();
  });

  it("more messages than any plan: the biggest one with the features, with extra messages", () => {
    const r = ask({ messages: 30000 });
    expect(r).toMatchObject({ needsTopup: true, cap: 15000 });
    expect(r.plan.id).toBe("pro");
  });

  it("follows the owner's numbers (a changed limit or price needs no code)", () => {
    const cheaperPro = PLANS.map((p) => (p.id === "pro" ? { ...p, price_amount: 89 } : p));
    expect(recommendPlan(cheaperPro, rates, { needs: ["story"], messages: 50, campaigns: 1, draws: 1, staff: 1 })!.plan.id).toBe("pro");
    expect(recommendPlan([], rates, { needs: [], messages: 50, campaigns: 1, draws: 1, staff: 1 })).toBeNull();
  });
});

describe("plan points customers cannot use yet", () => {
  it("Facebook and WhatsApp stay out of the prices until the owner opens them, then show on their own", async () => {
    const { exports } = await import("cloudflare:workers");
    const { DB, resetDb } = await import("./helpers");
    const { setSetting, OWNER_TENANT } = await import("../src/worker/lib/db");
    await resetDb();
    const get = async () => ((await (await (exports as any).default.fetch(new Request("https://hsn.example.workers.dev/api/public/plans"))).json()) as any).hidden_features;
    expect(await get()).toEqual(["facebook", "whatsapp"]);
    await setSetting(DB, OWNER_TENANT, "facebook_customers", true);
    expect(await get()).toEqual(["whatsapp"]);
    await setSetting(DB, OWNER_TENANT, "whatsapp_customers", true);
    expect(await get()).toEqual([]);
  });

  it("the sliders follow the owner's plans: up to the biggest limit, then unlimited", () => {
    // Messages: 15,000 at most, no unlimited plan.
    expect(stepsFor([50, 5000, 10000, 15000, 20000, 30000], [100, 1000, 5000, 15000]).at(-1)).toBe(15000);
    // Automations: 1 and 5 on the lower plans, unlimited on the two higher ones.
    expect(stepsFor([1, 2, 3, 4, 5, 6, 8, 10, 30], [1, 5, null, null])).toEqual([1, 2, 3, 4, 5, Infinity]);
    // A changed limit is a stop at once.
    expect(stepsFor([1, 2, 3, 4, 5], [7, null])).toEqual([1, 2, 3, 4, 5, 7, Infinity]);
    const st = [1, 2, 5, Infinity];
    expect(nearestStep(st, Infinity)).toBe(3);
    expect(nearestStep(st, 4)).toBe(2);
    expect(nearestStep([1, 2, 5], Infinity)).toBe(2);
  });
});
