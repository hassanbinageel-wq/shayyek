import { beforeEach, describe, expect, it } from "vitest";
import { DB, TEST_ENV, resetDb, seedCampaign } from "./helpers";
import { simulate } from "../src/worker/services/simulate";
import { simulateSchema } from "../src/shared/schemas";

beforeEach(async () => {
  await resetDb();
});

describe("simulator", () => {
  it("a chosen campaign limited to specific posts is simulated on one of its posts (not ignored as out of scope)", async () => {
    const cid = await seedCampaign({ scope: "selected", media_ids: ["reel_course_1"], status: "draft" } as any);
    const r: any = await simulate(TEST_ENV, 1, simulateSchema.parse({ campaign_id: cid, event: "comment", text: "أبغى الكورس", participant: "sim_user", reset: true }));
    const flat = JSON.stringify(r);
    expect(flat).not.toContain("media_not_in_scope");
    const ev = await DB.prepare("SELECT reason, status FROM webhook_events ORDER BY id DESC LIMIT 1").first<any>();
    expect(ev?.reason ?? "").not.toBe("media_not_in_scope");
    const flows = await DB.prepare("SELECT COUNT(*) AS n FROM conversation_flows WHERE campaign_id = ?").bind(cid).first<any>();
    expect(flows.n).toBe(1);
  });

  it("a test person in another account with the same name never answers for mine (follower known → content is sent)", async () => {
    const now = Date.now();
    const t2 = (await DB.prepare("INSERT INTO tenants (name, is_owner, status, created_at, updated_at) VALUES ('other', 0, 'active', ?, ?) RETURNING id").bind(now, now).first<any>()).id as number;
    // Another account simulates a stranger called «sim_user» (never messaged: no consent).
    await simulate(TEST_ENV, t2, simulateSchema.parse({ event: "comment", text: "أبغى الكورس", participant: "sim_user", reset: true }));
    // My account: «sim_user» messaged me before and follows me → the content goes straight away.
    const cid = await seedCampaign({ require_follow: true } as any);
    const r: any = await simulate(
      TEST_ENV,
      1,
      simulateSchema.parse({ campaign_id: cid, event: "comment", text: "أبغى الكورس", participant: "sim_user", reset: true, script: { follow: ["following"], known: true } }),
    );
    expect(r.ok).toBe(true);
    expect(r.flows[0].state).toBe("content_sent");
    expect(r.flows[0].last_follow_result).toBe("following");
  });

  // The four «حالة الشخص» choices on the simulator page, played to the end like a person would (tapping the buttons).
  const SCENARIOS: Record<string, { follow: string[]; known?: boolean }> = {
    non_follower_then_follow: { follow: ["not_following", "following"] },
    follower: { follow: ["following"] },
    known_follower: { follow: ["following"], known: true },
    known_non_follower: { follow: ["not_following", "following"], known: true },
  };
  for (const [name, script] of Object.entries(SCENARIOS)) {
    it(`scenario ${name}: the person ends up with the content`, async () => {
      const cid = await seedCampaign({ require_follow: true } as any);
      const base = { campaign_id: cid, text: "أبغى الكورس", participant: `p_${name}` };
      let r: any = await simulate(TEST_ENV, 1, simulateSchema.parse({ ...base, event: "comment", reset: true, script }));
      const taps: string[] = [];
      for (let i = 0; i < 4 && r.flows[0].state !== "content_sent"; i++) {
        const tap = r.flows[0].state === "awaiting_user_interaction" ? "start_button" : "verify_button";
        taps.push(tap);
        r = await simulate(TEST_ENV, 1, simulateSchema.parse({ ...base, event: tap }));
        expect(r.ok).toBe(true);
      }
      expect(r.flows[0].state).toBe("content_sent");
      const expected: Record<string, string[]> = {
        non_follower_then_follow: ["start_button", "verify_button"],
        follower: ["start_button"],
        known_follower: [],
        known_non_follower: ["verify_button"],
      };
      expect(taps).toEqual(expected[name]);
    });
  }
});
