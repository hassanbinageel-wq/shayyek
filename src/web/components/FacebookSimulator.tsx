import { useState } from "react";
import { api } from "../api";
import { openExternal } from "../platform";
import { Card, Field, toast, useAsync } from "./ui";
import { Icon } from "./Icon";
import { FB_KIND_LABEL, type FbRulesData } from "./FacebookRules";

type Reply = { channel: "dm" | "public"; text: string; buttons?: Array<{ title: string; payload?: string; url?: string }> };
type Sim = { status: "replied" | "ignored"; reason: string; rule?: { id: number; name: string; kind: string } | null; keyword?: string | null; replies: Reply[] };
type Line = { from: "user" | "page" | "note"; text: string; buttons?: Reply["buttons"] };
type Step = { title: string; sub?: string; ok: boolean };

const WHY: Record<string, string> = {
  no_rule_match: "ما فيه أتمتة تنطبق على هذا الكلام",
  plan: "باقتك ما تشمل فيسبوك",
  not_open: "فيسبوك مقفل على العملاء",
  automation_paused: "الأتمتة موقوفة من الإعدادات",
  menu_option_unavailable: "هذا الزر ما عاد موجود في القائمة",
  menu_no_keyword: "القائمة ما توصل إلا مع كلماتها",
  nothing_to_send: "الأتمتة ما فيها رد",
  welcome: "رسالة الترحيب",
  keyword: "رد على كلمة",
  menu_sent: "القائمة التلقائية",
  order_status: "رد «وين طلبي؟»",
  menu_option: "رد زر من القائمة",
  sent: "رد على التعليق",
  menu_off: "القائمة التلقائية حق ماسنجر متوقفة أو فاضية — شغّلها من «الرسائل» ← «القائمة التلقائية»",
};

/** Simulator for Facebook: a comment on a post or a Messenger message, answered like the live automation (dry run). */
/** `mode` "rules": the Facebook automations; "menu": the Messenger «القائمة التلقائية» only (like the Instagram tabs). */
export function FacebookSimulator({ pageName, pictureUrl, mode = "rules" }: { pageName: string; pictureUrl: string | null; mode?: "rules" | "menu" }) {
  const menuMode = mode === "menu";
  const { data } = useAsync(() => api<FbRulesData>("/api/facebook/rules"), []);
  const [ruleId, setRuleId] = useState<number | "">("");
  const [event, setEvent] = useState<"comment" | "message">(menuMode ? "message" : "comment");
  const [text, setText] = useState("");
  const [first, setFirst] = useState(true);
  const [busy, setBusy] = useState(false);
  const [comments, setComments] = useState<Line[]>([]);
  const [chat, setChat] = useState<Line[]>([]);
  const [steps, setSteps] = useState<Step[]>([]);
  const [started, setStarted] = useState(false);
  const [reply, setReply] = useState("");

  const pick = (id: number | "") => {
    setRuleId(id);
    const r = data?.rules.find((x) => x.id === id);
    if (!r) return;
    setEvent(r.kind === "comment" ? "comment" : "message");
    if (r.kind === "welcome") setFirst(true);
    if (r.keywords[0]) setText(r.keywords[0]);
  };

  const call = async (body: Record<string, unknown>, userLine: Line, where: "comment" | "chat", reset: boolean) => {
    setBusy(true);
    try {
      const r = await api<Sim>("/api/facebook/simulate", { body: { rule_id: menuMode ? null : ruleId || null, mode: menuMode ? "menu" : "rules", ...body } });
      const c = reset ? [] : [...comments];
      const m = reset ? [] : [...chat];
      (where === "comment" ? c : m).push(userLine);
      for (const x of r.replies) (x.channel === "public" ? c : m).push({ from: "page", text: x.text, buttons: x.buttons });
      if (r.status === "ignored") m.push({ from: "note", text: `ℹ️ ما فيه رد: ${WHY[r.reason] ?? r.reason}` });
      setComments(c);
      setChat(m);
      setSteps((s) => [
        ...(reset ? [] : s),
        {
          ok: r.status === "replied",
          title: `${where === "comment" ? "تعليق" : userLine.buttons ? "ضغطة زر" : "رسالة"}: «${userLine.text}»`,
          sub: r.status === "replied" ? [r.rule?.name, WHY[r.reason] ?? r.reason, r.keyword ? `الكلمة «${r.keyword}»` : ""].filter(Boolean).join(" · ") : WHY[r.reason] ?? r.reason,
        },
      ]);
      setStarted(true);
    } catch (e: any) {
      toast(e.message, "bad");
    } finally {
      setBusy(false);
    }
  };
  const run = () => (event === "comment" ? call({ event, text }, { from: "user", text }, "comment", true) : call({ event, text, first_time: first }, { from: "user", text }, "chat", true));
  const tap = (b: NonNullable<Reply["buttons"]>[number]) => {
    if (b.url) return void openExternal(b.url);
    call({ event: "message", text: b.title, payload: b.payload }, { from: "user", text: b.title, buttons: [] }, "chat", false);
  };
  const send = () => {
    if (!reply.trim()) return;
    call({ event: "message", text: reply, first_time: false }, { from: "user", text: reply }, "chat", false);
    setReply("");
  };
  const avatar = pictureUrl ? <img src={pictureUrl} alt="" referrerPolicy="no-referrer" className="size-7 shrink-0 rounded-full object-cover" /> : <span className="grid size-7 shrink-0 place-items-center rounded-full bg-[#0866FF] font-[Arial] text-xs font-black text-white">f</span>;

  return (
    <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_340px] xl:grid-cols-[minmax(0,1fr)_340px_minmax(0,1fr)]">
      <Card title={menuMode ? "💬 تجربة القائمة التلقائية (ماسنجر)" : "السيناريو"}>
        <div className="space-y-4">
          {menuMode ? (
            <p className="muted text-sm">اكتب أي رسالة كأنك شخص يراسل صفحتك، وتوصلك القائمة. اضغط أزرارها وتشوف رد كل زر. القائمة اللي تشوفها هي آخر نسخة محفوظة.</p>
          ) : (<>
          <Field label="الأتمتة" hint="اختيار أتمتة يجرّبها حتى لو متوقفة. بدون اختيار تُستخدم الأتمتات النشطة والقائمة التلقائية.">
            <select className="input" value={ruleId} onChange={(e) => pick(e.target.value ? Number(e.target.value) : "")}>
              <option value="">— الأتمتة النشطة —</option>
              {data?.rules.map((r) => <option key={r.id} value={r.id}>{r.name} · {FB_KIND_LABEL[r.kind]}</option>)}
            </select>
          </Field>
          <div>
            <div className="font-display mb-1.5 text-[13px] font-bold text-[var(--text-2)]">نوع الحدث</div>
            <div className="flex flex-wrap gap-2">
              {([["comment", "💬 تعليق على منشور"], ["message", "✉️ رسالة ماسنجر"]] as const).map(([k, l]) => (
                <button key={k} type="button" onClick={() => setEvent(k)} className={`rounded-2xl border px-4 py-2.5 text-sm font-bold transition ${event === k ? "border-[#0866FF] bg-[#0866FF]/10 text-[#0866FF]" : "border-[var(--border)] hover:bg-[var(--surface-2)]"}`}>{l}</button>
              ))}
            </div>
          </div>
          </>)}
          <Field label={event === "comment" ? "نص التعليق" : "نص الرسالة"}>
            <input className="input" value={text} onChange={(e) => setText(e.target.value)} placeholder={event === "comment" ? "اكتب التعليق كما يكتبه الشخص" : "اكتب الرسالة كما يكتبها الشخص"} />
          </Field>
          {event === "message" && !menuMode && (
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="accent-blue-600" checked={first} onChange={(e) => setFirst(e.target.checked)} /> أول مرة يراسل صفحتك (تجربة رسالة الترحيب)</label>
          )}
          <button className="btn btn-primary w-full !min-h-[52px] !bg-[#0866FF] !bg-none text-base" disabled={busy} onClick={run}>
            <Icon name="play" size={20} />{busy ? "جارٍ التشغيل…" : "تشغيل"}
          </button>
        </div>
      </Card>

      <div className="card overflow-hidden p-0 lg:sticky lg:top-20 lg:self-start">
        <div className="flex items-center gap-2 border-b border-[var(--border)] px-3 py-2.5">
          {avatar}
          <b className="truncate text-sm">{pageName}</b>
          <span className="muted mr-auto text-[11px]">معاينة</span>
        </div>
        {(event === "comment" || comments.length > 0) && (
          <div className="border-b border-[var(--border)] p-3">
            <div className="muted mb-2 text-[11px] font-bold">التعليقات على المنشور</div>
            {!comments.length ? <p className="muted py-2 text-center text-xs">شغّل السيناريو وبيظهر التعليق هنا</p> : (
              <div className="space-y-2">
                {comments.map((l, i) => (
                  <div key={i} className={`flex gap-2 ${l.from === "page" ? "mr-8" : ""}`}>
                    {l.from === "page" ? avatar : <span className="grid size-7 shrink-0 place-items-center rounded-full bg-slate-300 text-xs font-bold text-slate-700">س</span>}
                    <div className="rounded-2xl bg-[var(--surface-2)] px-3 py-1.5 text-sm"><b className="block text-xs">{l.from === "page" ? pageName : "سارة"}</b>{l.text}</div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
        <div className="p-3">
          <div className="mb-2 flex items-center gap-2 text-[11px] font-bold"><span className="grid size-5 place-items-center rounded-full bg-gradient-to-br from-[#00b2ff] to-[#006aff] text-[10px] text-white">✉</span><span className="muted">ماسنجر</span></div>
          <div className="min-h-[220px] space-y-2 rounded-2xl bg-[var(--surface-2)] p-2.5">
            {!chat.length ? <p className="muted py-16 text-center text-xs">{started ? "ما وصل شي في ماسنجر" : "اختر السيناريو واضغط «تشغيل»"}</p> : chat.map((l, i) =>
              l.from === "note" ? (
                <p key={i} className="muted rounded-xl border border-dashed border-[var(--border)] px-2 py-1.5 text-center text-xs">{l.text}</p>
              ) : l.from === "user" ? (
                <div key={i} className="flex justify-end"><span className="max-w-[80%] rounded-2xl bg-[var(--surface)] px-3 py-1.5 text-sm shadow-sm">{l.text}</span></div>
              ) : (
                <div key={i} className="flex items-end gap-1.5">
                  {avatar}
                  <div className="max-w-[82%]">
                    <div className="whitespace-pre-wrap break-words rounded-2xl bg-[#0084ff] px-3 py-1.5 text-sm text-white">{l.text}</div>
                    {!!l.buttons?.length && (
                      <div className="mt-1 grid gap-1">
                        {l.buttons.map((b, k) => (
                          <button key={k} type="button" disabled={busy} onClick={() => tap(b)} className="rounded-xl border border-[#0084ff]/40 bg-[var(--surface)] px-3 py-1.5 text-sm font-bold text-[#0084ff]">{b.url ? "🔗 " : ""}{b.title}</button>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              ),
            )}
          </div>
          <div className="mt-2 flex gap-2">
            <input className="input min-w-0 flex-1" value={reply} disabled={!started || busy} onChange={(e) => setReply(e.target.value)} onKeyDown={(e) => e.key === "Enter" && send()} placeholder={started ? "اكتب رسالة كأنك الشخص…" : "شغّل السيناريو أولًا"} />
            <button type="button" className="btn btn-primary shrink-0 !bg-[#0866FF] !bg-none" disabled={!started || busy || !reply.trim()} onClick={send}><Icon name="send" size={18} /></button>
          </div>
          <p className="muted mt-2 text-[11px]">👆 اضغط الأزرار داخل الرسائل للتفاعل. ما يُرسل شي لفيسبوك ولا ينحسب من باقتك.</p>
        </div>
      </div>

      <Card title="الخط الزمني" className="lg:col-span-2 xl:col-span-1">
        {!steps.length ? (
          <ol className="muted list-decimal space-y-1.5 pr-5 text-sm">
            <li>{menuMode ? "اكتب رسالة واضغط «تشغيل»." : "اختر الأتمتة ونوع الحدث واكتب الكلام، واضغط «تشغيل»."}</li>
            <li>يظهر الرد تحت التعليق، والرسالة في ماسنجر، مثل ما يشوفها الشخص.</li>
            <li>اضغط أزرار القائمة أو اكتب رسالة ثانية.</li>
            <li>كل خطوة تظهر هنا: أي أتمتة ردّت وليش.</li>
          </ol>
        ) : (
          <ol className="relative space-y-5 pr-6">
            <span className="absolute bottom-2 right-[7px] top-2 w-0.5 rounded bg-[var(--border)]" aria-hidden />
            {steps.map((t, i) => (
              <li key={i} className="relative">
                <span className="absolute -right-6 top-1 h-4 w-4 rounded-full border-[3px] border-[var(--surface)]" style={{ background: t.ok ? "#0866FF" : "#94a3b8" }} aria-hidden />
                <div className="font-display text-[15px] font-bold">{t.title}</div>
                {t.sub && <div className="muted mt-0.5 text-[13px]">{t.sub}</div>}
              </li>
            ))}
          </ol>
        )}
      </Card>
    </div>
  );
}
