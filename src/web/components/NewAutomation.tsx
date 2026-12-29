import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { api } from "../api";
import { navigate } from "../App";
import { BrandTile } from "./BrandLogos";
import { Icon } from "./Icon";
import { Modal, Spinner } from "./ui";

type Channels = { fb: boolean; wa: boolean };

/**
 * «أتمتة جديدة — على أي منصة؟». Pressing the button before the platforms are known waits for them here (never straight
 * to Instagram); a customer with Instagram only goes on to its wizard. `channels`: null while the page still loads
 * them, left out when the page does not ask itself.
 */
export function NewAutomationChooser({ open, onClose, channels, onWhatsapp }: { open: boolean; onClose: () => void; channels?: Channels | null; onWhatsapp?: () => void }) {
  const [own, setOwn] = useState<Channels | null>(null);
  const asks = channels === undefined;
  useEffect(() => {
    if (!open || !asks) return;
    let alive = true;
    setOwn(null);
    void Promise.all(["/api/facebook", "/api/whatsapp"].map((u) => api<any>(u).catch(() => null))).then(([f, w]) => alive && setOwn({ fb: !!f?.allowed && !!f?.page, wa: !!w?.allowed && !!w?.account }));
    return () => {
      alive = false;
    };
  }, [open, asks]);
  const ch = asks ? own : channels;
  const igOnly = !!ch && !ch.fb && !ch.wa;
  useEffect(() => {
    if (!open || !igOnly) return;
    onClose();
    navigate("/campaigns/new");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, igOnly]);
  const tile = (brand: "instagram" | "facebook" | "whatsapp", name: string, desc: string, hover: string, go: () => void) => (
    <button type="button" className={`flex flex-col items-center gap-2 rounded-2xl border border-[var(--border)] p-5 text-center transition hover:bg-[var(--surface-2)] ${hover}`} onClick={() => { onClose(); go(); }}>
      <BrandTile brand={brand} />
      <b className="font-display">{name}</b>
      <span className="muted text-xs">{desc}</span>
    </button>
  );
  return (
    <Modal open={open} onClose={onClose} title="أتمتة جديدة — على أي منصة؟" center>
      {!ch || igOnly ? (
        <Spinner />
      ) : (
        <div className={`grid gap-3 ${ch.fb && ch.wa ? "sm:grid-cols-3" : "sm:grid-cols-2"}`}>
          {tile("instagram", "إنستقرام", "تعليقات المنشورات والريلز، الستوري، المنشن", "hover:border-pink-400", () => navigate("/campaigns/new"))}
          {ch.fb && tile("facebook", "فيسبوك", "تعليقات الصفحة، رسائل ماسنجر، رسالة ترحيب", "hover:border-blue-400", () => navigate("/campaigns/fb/new"))}
          {ch.wa && tile("whatsapp", "واتساب", "رسالة ترحيب، رد حسب الكلمة، أزرار", "hover:border-emerald-400", () => (onWhatsapp ? onWhatsapp() : navigate("/campaigns?wa=new")))}
        </div>
      )}
    </Modal>
  );
}

/** The button with its chooser: the dashboard's, and the round one in the phone's bottom bar. */
export function NewAutomationButton({ round = false }: { round?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      {round ? (
        <button type="button" className="grad -mt-5 flex h-14 w-14 items-center justify-center rounded-2xl text-white shadow-lg shadow-violet-500/40" aria-label="أتمتة جديدة" onClick={() => setOpen(true)}><Icon name="plus" size={26} /></button>
      ) : (
        <button type="button" className="btn btn-primary" onClick={() => setOpen(true)}><Icon name="plus" size={18} />أتمتة جديدة</button>
      )}
      {/* On the page itself: inside the bottom bar it would sit under its layer. */}
      {createPortal(<NewAutomationChooser open={open} onClose={() => setOpen(false)} />, document.body)}
    </>
  );
}
