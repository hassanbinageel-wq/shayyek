import { useLayoutEffect, useRef, useState } from "react";
import { Icon } from "./Icon";
import { Alert, Field, Modal, toast } from "./ui";
import { LinkEditor, pathTo, replaceNode, withStyles } from "./DmMenuEditor";
import { MENU_LIMITS, menuProblem, newKey, type MenuNode } from "../../shared/menu";

/** Room needed to show the edit form beside the phone; narrower, the form opens as a sheet from the bottom. */
const SIDE_BY_SIDE = 600;

/**
 * A campaign's own «قائمة تفاعلية», edited on the conversation itself: the phone shows the first message and, below it,
 * the reply of each button tapped. Tapping a message or a button opens it for editing.
 */
export function CampaignMenuEditor({ root, onChange, username, avatarUrl }: { root: MenuNode; onChange: (root: MenuNode) => void; username: string; avatarUrl?: string | null }) {
  const [openKey, setOpenKey] = useState<string>(root.key); // the conversation goes down to this message
  const [editKey, setEditKey] = useState<string>(root.key);
  const [sheet, setSheet] = useState(false);
  const [wide, setWide] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const measure = () => setWide(el.clientWidth >= SIDE_BY_SIDE);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const found = pathTo(root, openKey);
  const path = found.length ? found : [root];
  const editPath = pathTo(root, editKey);
  const node = editPath[editPath.length - 1] ?? root;
  const depth = Math.max(0, editPath.length - 1);
  const parent = depth ? editPath[depth - 1] : null;
  const problem = menuProblem(withStyles(root));
  const setNode = (n: MenuNode) => onChange(withStyles(n.key === root.key ? n : replaceNode(root, n.key, n)));
  const edit = (key: string, open = key) => {
    setOpenKey(open);
    setEditKey(key);
    setSheet(true);
  };
  const canAdd = (n: MenuNode, d: number) => d + 1 < MENU_LIMITS.depth && n.children.length < MENU_LIMITS.quick;
  const add = (n: MenuNode) => {
    if (n.children.length >= MENU_LIMITS.quick) return toast(`الحد ${MENU_LIMITS.quick} أزرار`, "bad");
    const c: MenuNode = { key: newKey(), label: "", text: "", link: null, style: "buttons", children: [] };
    setNode({ ...n, children: [...n.children, c] });
    edit(c.key);
  };
  const remove = () => {
    if (!parent) return;
    onChange(withStyles(replaceNode(root, node.key, null)));
    setOpenKey(parent.key);
    setEditKey(parent.key);
    setSheet(false);
  };
  const at = parent ? parent.children.findIndex((c) => c.key === node.key) : -1;
  const move = (d: -1 | 1) => {
    if (!parent || !parent.children[at + d]) return;
    const ch = [...parent.children];
    [ch[at], ch[at + d]] = [ch[at + d], ch[at]];
    setNode({ ...parent, children: ch });
  };

  const title = depth === 0 ? "الرسالة الأولى" : node.label ? `زر «${node.label}»` : "زر جديد";
  const form = (
    <div className="space-y-3" key={node.key}>
      {depth > 0 && (
        <Field label="اسم الزر" hint={`${node.label.length}/${MENU_LIMITS.label}`}>
          <input className="input" autoFocus={!node.label} maxLength={MENU_LIMITS.label} value={node.label} onChange={(e) => setNode({ ...node, label: e.target.value })} placeholder="مثل: الأسعار" />
        </Field>
      )}
      <Field label={depth === 0 ? "نص الرسالة" : "لما يضغطه يوصله"}>
        <textarea className="input min-h-[5.5rem]" maxLength={MENU_LIMITS.text} value={node.text} onChange={(e) => setNode({ ...node, text: e.target.value })} placeholder={depth === 0 ? "أهلًا 👋 اختر من الأزرار:" : "اكتب الرد اللي يوصل للعميل"} />
      </Field>
      <LinkEditor node={node} onChange={setNode} />
      <div className="flex flex-wrap gap-2">
        {canAdd(node, depth) && <button type="button" className="btn btn-ghost min-h-9 text-sm" onClick={() => add(node)}><Icon name="plus" size={15} />زر تحته</button>}
        {parent && parent.children.length > 1 && (
          <>
            <button type="button" className="btn btn-ghost min-h-9 px-3 text-sm" disabled={at === 0} onClick={() => move(-1)} aria-label="قدّم الزر">↑</button>
            <button type="button" className="btn btn-ghost min-h-9 px-3 text-sm" disabled={at === parent.children.length - 1} onClick={() => move(1)} aria-label="أخّر الزر">↓</button>
          </>
        )}
        {parent && <button type="button" className="btn btn-ghost min-h-9 text-sm text-red-600" onClick={remove}>حذف{node.children.length ? " مع أزراره" : ""}</button>}
      </div>
    </div>
  );

  const on = "outline outline-2 outline-violet-400";
  const chat = (
    <div className={`mx-auto w-full max-w-[340px] shrink-0 bg-black text-white ${wide ? "rounded-[2.25rem] border-[9px] border-slate-900 dark:border-slate-700" : "rounded-3xl"}`} data-menu-chat>
      <div className="flex items-center gap-2 border-b border-white/10 px-4 py-3">
        {avatarUrl ? <img src={avatarUrl} alt="" referrerPolicy="no-referrer" className="h-7 w-7 rounded-full object-cover" /> : <span className="h-7 w-7 rounded-full bg-gradient-to-br from-violet-600 via-fuchsia-600 to-orange-500" />}
        <span className="truncate text-sm font-bold" dir="ltr">{username}</span>
      </div>
      <div className="flex min-h-[340px] flex-col gap-3 px-3 py-4 text-sm leading-relaxed">
        {path.map((n, d) => {
          const picked = path[d + 1]?.key;
          const btn = "block w-full truncate rounded-xl px-3 py-2.5 text-center font-semibold transition";
          return (
            <div key={n.key} className="flex flex-col gap-3">
              {d > 0 && <div className="max-w-[75%] self-end truncate rounded-2xl rounded-bl-md bg-violet-600 px-3.5 py-2">{n.label || "زر جديد"}</div>}
              <div className="w-[88%] space-y-1.5 rounded-2xl rounded-br-md bg-[#262626] p-2.5">
                <button type="button" onClick={() => edit(n.key)} className={`flex w-full items-start gap-2 rounded-lg px-1.5 py-1 text-start ${wide && node.key === n.key ? on : ""}`} aria-label={`تعديل نص ${d === 0 ? "الرسالة الأولى" : `«${n.label || "زر جديد"}»`}`}>
                  <span className={`min-w-0 flex-1 whitespace-pre-wrap break-words ${n.text ? "" : "text-white/50"}`}>{n.text || "اكتب الرد…"}</span>
                  <span className="text-violet-300" aria-hidden>✎</span>
                </button>
                {n.link && <button type="button" onClick={() => edit(n.key)} className={`${btn} bg-white/10 hover:bg-white/20`}>🔗 {n.link.title || "الرابط"}</button>}
                {n.children.map((c) => (
                  <button key={c.key} type="button" aria-pressed={c.key === picked} onClick={() => edit(c.key)} className={`${btn} ${c.key === picked ? `bg-violet-500/35 ${on}` : "bg-white/10 hover:bg-white/20"} ${c.label ? "" : "text-white/60"}`}>
                    {c.label || "زر جديد"}
                  </button>
                ))}
                {canAdd(n, d) && <button type="button" onClick={() => add(n)} className="block w-full rounded-xl border border-dashed border-violet-400 px-3 py-2 text-center text-[13px] font-bold text-violet-300 hover:bg-white/5">+ زر</button>}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );

  return (
    <div ref={wrap} className="space-y-3">
      <p className="muted text-sm">اضغط أي رسالة أو زر على الشاشة عشان تعدّله.</p>
      <div className={wide ? "grid grid-cols-[minmax(0,1fr)_340px] items-start gap-6" : ""}>
        {chat}
        {wide && (
          <div className="order-first rounded-2xl border border-[var(--border)] p-4 lg:sticky lg:top-20">
            <b className="font-display mb-3 block text-base">✏️ {title}</b>
            {form}
            <p className="muted mt-3 text-xs">التعديل يظهر على الشاشة وأنت تكتب.</p>
          </div>
        )}
      </div>
      {!wide && (
        <Modal open={sheet} onClose={() => setSheet(false)} title={`✏️ ${title}`}>
          {form}
          <button type="button" className="btn btn-primary mt-4 w-full" onClick={() => setSheet(false)}>تم</button>
        </Modal>
      )}
      {problem && <Alert tone="warn">{problem}</Alert>}
    </div>
  );
}
