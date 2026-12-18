import { all, first } from "../lib/db";

const DAY = 86_400_000;

/**
 * Facebook figures for «التحليلات», from what Shayyek itself recorded (no Page insights: those need read_insights).
 * Everything is limited to this tenant and its connected Page.
 */
export async function facebookAnalytics(db: D1Database, tenantId: number, f: { from: number; to: number; tzOffsetMin: number }) {
  const off = f.tzOffsetMin * 60_000;
  const page = await first<{ page_id: string }>(db, "SELECT page_id FROM facebook_pages WHERE tenant_id = ? AND status != 'disconnected' ORDER BY updated_at DESC LIMIT 1", tenantId);
  const dayOf = (ms: number) => Math.floor((ms + off) / DAY);

  // New comments people wrote on the Page's posts (the Page's own replies are left out).
  const commentRows = page
    ? await all<{ at: number; who: string | null }>(
        db,
        `SELECT received_at AS at, json_extract(payload, '$.value.from.id') AS who FROM facebook_events
          WHERE page_id = ? AND kind = 'feed' AND received_at >= ? AND received_at < ?
            AND json_extract(payload, '$.value.item') = 'comment' AND json_extract(payload, '$.value.verb') = 'add'
            AND COALESCE(json_extract(payload, '$.value.from.id'), '') != ?`,
        page.page_id, f.from, f.to, page.page_id,
      )
    : [];

  const replies = await all<{ rule_id: number | null; from_id: string; public_status: string; dm_status: string; error: string | null; created_at: number; comment_id: string }>(
    db,
    "SELECT rule_id, from_id, public_status, dm_status, error, created_at, comment_id FROM facebook_replies WHERE tenant_id = ? AND created_at >= ? AND created_at < ?",
    tenantId, f.from, f.to,
  );
  const isComment = (r: { comment_id: string }) => !r.comment_id.startsWith("m:") && !r.comment_id.startsWith("menu:");
  const commentReplies = replies.filter(isComment);

  const msgs = await all<{ direction: string; source: string; participant_id: number; created_at: number }>(
    db,
    `SELECT m.direction, m.source, m.participant_id, m.created_at FROM fb_messages m JOIN fb_participants p ON p.id = m.participant_id
      WHERE p.tenant_id = ? AND m.created_at >= ? AND m.created_at < ?`,
    tenantId, f.from, f.to,
  );
  const people = await first<{ new_people: number; welcomed: number }>(
    db,
    `SELECT COALESCE(SUM(created_at >= ?1 AND created_at < ?2), 0) AS new_people, COALESCE(SUM(welcomed_at >= ?1 AND welcomed_at < ?2), 0) AS welcomed
       FROM fb_participants WHERE tenant_id = ?3`,
    f.from, f.to, tenantId,
  );

  const inbound = msgs.filter((m) => m.direction === "in");
  const out = msgs.filter((m) => m.direction === "out");

  // Day by day: comments, private replies sent, Messenger messages received.
  const first0 = dayOf(f.from);
  const last0 = dayOf(f.to - 1);
  const series = [] as Array<{ day: number; comments: number; dm: number; messages: number }>;
  for (let d = first0; d <= last0 && series.length < 400; d++) series.push({ day: d, comments: 0, dm: 0, messages: 0 });
  const at = (ms: number) => series[dayOf(ms) - first0];
  for (const c of commentRows) at(c.at) && at(c.at).comments++;
  for (const r of replies) if (r.dm_status === "sent" && at(r.created_at)) at(r.created_at).dm++;
  for (const m of inbound) at(m.created_at) && at(m.created_at).messages++;

  const rules = await all<{ id: number; name: string; kind: string | null; status: string }>(db, "SELECT id, name, kind, status FROM facebook_rules WHERE tenant_id = ? ORDER BY id", tenantId);
  const perRule = rules
    .map((r) => {
      const rs = replies.filter((x) => x.rule_id === r.id);
      return {
        id: r.id,
        name: r.name,
        kind: r.kind ?? "comment",
        status: r.status,
        triggers: rs.length,
        reached: new Set(rs.filter((x) => x.dm_status === "sent").map((x) => x.from_id)).size,
        dm: rs.filter((x) => x.dm_status === "sent").length,
        pub: rs.filter((x) => x.public_status === "sent").length,
        failed: rs.filter((x) => x.dm_status === "failed" || x.public_status === "failed").length,
      };
    })
    .filter((r) => r.triggers > 0 || r.status === "active");

  return {
    connected: !!page,
    comments: { total: commentRows.length, people: new Set(commentRows.map((c) => c.who).filter(Boolean)).size },
    automation: {
      matched: commentReplies.length,
      people: new Set(replies.filter((r) => r.dm_status === "sent" || r.public_status === "sent").map((r) => r.from_id)).size,
      dm: replies.filter((r) => r.dm_status === "sent").length,
      pub: replies.filter((r) => r.public_status === "sent").length,
      failed: replies.filter((r) => r.dm_status === "failed" || r.public_status === "failed").length,
      limited: replies.filter((r) => r.error === "cooldown" || r.error === "quota").length,
    },
    messenger: {
      received: inbound.length,
      people: new Set(inbound.map((m) => m.participant_id)).size,
      new_people: people?.new_people ?? 0,
      welcomed: people?.welcomed ?? 0,
      bot: out.filter((m) => m.source === "bot").length,
      manual: out.filter((m) => m.source === "manual" || m.source === "app").length,
    },
    series,
    rules: perRule,
  };
}
