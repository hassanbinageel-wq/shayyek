import { exports } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { DB, resetDb, seedAccount } from "./helpers";

const BASE = "https://hsn.example.workers.dev";
const SELF = (exports as any).default as { fetch: (r: Request) => Promise<Response> };
type H = Record<string, string>;
async function call(path: string, h: H = {}, method = "GET", body?: unknown) {
  const r = await SELF.fetch(new Request(BASE + path, { method, headers: { "Content-Type": "application/json", ...h }, body: body === undefined ? undefined : JSON.stringify(body) }));
  return { status: r.status, body: (await r.json().catch(() => null)) as any };
}
async function login(u: string, p: string): Promise<H> {
  return { Authorization: `Bearer ${(await call("/api/auth/login", {}, "POST", { username: u, password: p, client: "app" })).body.token}` };
}
let OWNER: H, A: H, B: H;
beforeEach(async () => {
  await resetDb();
  await seedAccount();
  await call("/api/auth/setup", {}, "POST", { setup_token: "test_setup_token_123456", username: "admin", password: "a-very-strong-password" });
  OWNER = await login("admin", "a-very-strong-password");
  await call("/api/owner/tenants", OWNER, "POST", { name: "متجر أ", username: "shop_a", password: "another-strong-password" });
  await call("/api/owner/tenants", OWNER, "POST", { name: "متجر ب", username: "shop_b", password: "another-strong-password" });
  A = await login("shop_a", "another-strong-password");
  B = await login("shop_b", "another-strong-password");
});
const ticket = (h: H, subject = "مشكلة في الربط") => call("/api/support", h, "POST", { category: "tech", subject, body: "ما يشتغل الربط" });

describe("support: fewer, clearer messages", () => {
  it("one open request at a time; after it is solved a new one opens; at most 2 new a day", async () => {
    const first = await ticket(A);
    expect(first.status).toBe(200);
    const again = await ticket(A, "سؤال ثاني");
    expect(again.status).toBe(409);
    expect(again.body.error).toMatchObject({ code: "open_ticket", details: { thread_id: first.body.id } });
    // another customer is not affected
    expect((await ticket(B)).status).toBe(200);
    // solved → a new request is allowed (2nd today), then the daily limit
    expect((await call(`/api/owner/support/${first.body.id}/reply`, OWNER, "POST", { body: "انحلت ✅", state: "resolved" })).status).toBe(200);
    const second = await ticket(A, "سؤال ثاني");
    expect(second.status).toBe(200);
    await call(`/api/owner/support/${second.body.id}/reply`, OWNER, "POST", { body: "تم", state: "resolved" });
    const third = await ticket(A, "سؤال ثالث");
    expect(third.status).toBe(429);
    expect(third.body.error.message).toContain("طلبين");
  });

  it("3 messages in a row with no answer: on hold until we reply (no timer), then open again", async () => {
    const t = (await ticket(A)).body.id; // message 1
    expect((await call(`/api/support/${t}/reply`, A, "POST", { body: "ثانية" })).status).toBe(200); // 2
    expect((await call(`/api/support/${t}/reply`, A, "POST", { body: "ثالثة" })).status).toBe(200); // 3
    const held = await call(`/api/support/${t}/reply`, A, "POST", { body: "رابعة" });
    expect(held.status).toBe(429);
    expect(held.body.error.code).toBe("wait_reply");
    expect((await call(`/api/support/${t}`, A)).body.hold).toBe(true);
    const n = (await DB.prepare("SELECT COUNT(*) AS n FROM support_messages WHERE thread_id = ?").bind(t).first<any>()).n;
    expect(n).toBe(3);
    // we reply → open again
    await call(`/api/owner/support/${t}/reply`, OWNER, "POST", { body: "معك", state: "waiting" });
    expect((await call(`/api/support/${t}`, A)).body.hold).toBe(false);
    expect((await call(`/api/support/${t}/reply`, A, "POST", { body: "شكرًا" })).status).toBe(200);
  });
});
