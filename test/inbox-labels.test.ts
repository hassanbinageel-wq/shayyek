import { beforeEach, describe, expect, it } from "vitest";
import { DB, resetDb, seedAccount } from "./helpers";
import { deleteConversation, recordMessage, suggestLabel } from "../src/worker/services/inbox";

beforeEach(async () => {
  await resetDb();
  await seedAccount();
});

describe("inbox labels", () => {
  it("suggests a label from the person's words: complaint > order > inquiry", () => {
    expect(suggestLabel("بكم الجاكيت؟")).toBe("inquiry");
    expect(suggestLabel("هل متوفر مقاس L")).toBe("inquiry");
    expect(suggestLabel("ابي اطلب ٢ حبة")).toBe("order");
    expect(suggestLabel("طلبي متأخر وما وصل للحين")).toBe("complaint");
    expect(suggestLabel("أهلاً")).toBeNull(); // a greeting is not a question
    expect(suggestLabel("")).toBeNull();
  });

  it("deleting a conversation removes its messages only, and a new message brings it back", async () => {
    const acc = await DB.prepare("SELECT id FROM instagram_accounts").first<any>();
    const now = Date.now();
    const ids: number[] = [];
    for (const u of ["d1", "d2"]) {
      const p = await DB.prepare("INSERT INTO participants (account_id, igsid, last_user_message_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?) RETURNING id").bind(acc.id, u, now, now, now).first<any>();
      ids.push(p.id);
      await recordMessage(DB, { accountId: acc.id, participantId: p.id, direction: "in", source: "user", text: "كم السعر؟", at: now });
    }
    await deleteConversation(DB, "instagram", ids[0]);
    const count = async (id: number) => (await DB.prepare("SELECT COUNT(*) AS n FROM messages WHERE participant_id = ?").bind(id).first<any>()).n;
    expect([await count(ids[0]), await count(ids[1])]).toEqual([0, 1]);
    expect(await DB.prepare("SELECT last_message_at, inbox_label, last_user_message_at FROM participants WHERE id = ?").bind(ids[0]).first<any>()).toEqual({ last_message_at: null, inbox_label: null, last_user_message_at: now });
    await recordMessage(DB, { accountId: acc.id, participantId: ids[0], direction: "in", source: "user", text: "أهلًا", at: now + 5 });
    expect((await DB.prepare("SELECT last_message_at FROM participants WHERE id = ?").bind(ids[0]).first<any>()).last_message_at).toBe(now + 5);
  });

  it("labels a conversation from incoming messages, and never overrides the merchant's own label", async () => {
    const acc = await DB.prepare("SELECT id FROM instagram_accounts").first<any>();
    const now = Date.now();
    const p = await DB.prepare("INSERT INTO participants (account_id, igsid, created_at, updated_at) VALUES (?, 'u1', ?, ?) RETURNING id").bind(acc.id, now, now).first<any>();
    const msg = (text: string, direction: "in" | "out" = "in") => recordMessage(DB, { accountId: acc.id, participantId: p.id, direction, source: direction === "in" ? "user" : "manual", text, at: Date.now() });
    const label = async () => (await DB.prepare("SELECT inbox_label, inbox_label_source FROM participants WHERE id = ?").bind(p.id).first<any>());
    await msg("كم السعر؟");
    expect(await label()).toMatchObject({ inbox_label: "inquiry", inbox_label_source: "auto" });
    await msg("وصلني تالف", "out"); // our own message never labels
    expect((await label()).inbox_label).toBe("inquiry");
    await msg("ابي اطلب");
    expect((await label()).inbox_label).toBe("order");
    await DB.prepare("UPDATE participants SET inbox_label = 'other', inbox_label_source = 'manual' WHERE id = ?").bind(p.id).run();
    await msg("المنتج وصلني مكسور");
    expect(await label()).toMatchObject({ inbox_label: "other", inbox_label_source: "manual" });
  });
});
