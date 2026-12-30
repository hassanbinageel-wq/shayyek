import { useEffect } from "react";
import { api } from "../api";
import { BrandTile, FacebookLogo, InstagramLogo } from "./BrandLogos";
import { Modal, Spinner, useAsync } from "./ui";
import { hasPlatform } from "../lib/me";

export type Platform = "" | "instagram" | "facebook";

/** Facebook is shown only when it is open for this customer and a Page is connected. */
export function useFacebookAvail(): boolean {
  const fb = useAsync(() => api<any>("/api/facebook").catch(() => null), [], undefined, "/api/facebook");
  return !!fb.data?.allowed && !!fb.data?.page;
}

/** «كل المنصات» as text, then the Instagram and Facebook logos (the same filter as «الأتمتة»). */
export function PlatformFilter({ value, onChange, allLabel = "كل المنصات" }: { value: Platform; onChange: (v: Platform) => void; allLabel?: string }) {
  return (
    <div className="seg max-w-full overflow-x-auto" role="group" aria-label="تصفية حسب المنصة">
      {([["", allLabel], ["instagram", "إنستقرام"], ["facebook", "فيسبوك"]] as const).filter(([v]) => !v || hasPlatform(v)).map(([v, l]) => (
        <button key={v} type="button" aria-pressed={value === v} aria-label={l} title={l} className={value === v ? "on" : ""} onClick={() => onChange(v)}>
          {v === "instagram" ? <InstagramLogo size={22} /> : v === "facebook" ? <FacebookLogo size={22} /> : l}
        </button>
      ))}
    </div>
  );
}

type Choice = { desc: string; onPick?: () => void; soon?: string };

/** «… — على أي منصة؟»: Instagram or Facebook, as when creating an automation. A choice with `soon` is shown locked. */
export function PlatformChooser({ open, onClose, title, instagram, facebook, loading, single }: { open: boolean; onClose: () => void; title: string; instagram: Choice; facebook: Choice; loading: boolean; single: boolean }) {
  // Pressed before the platforms are known: waits here. Instagram only: straight on to it.
  const skip = open && !loading && single;
  useEffect(() => {
    if (!skip) return;
    onClose();
    instagram.onPick?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [skip]);
  const tile = (brand: "instagram" | "facebook", name: string, choice: Choice) => {
    // A staff member without this platform sees it locked.
    const c: Choice = hasPlatform(brand) ? choice : { ...choice, onPick: undefined, soon: "هذي المنصة غير مفتوحة لك" };
    return (
    <button
      type="button"
      disabled={!!c.soon}
      className={`relative flex flex-col items-center gap-2 rounded-2xl border border-[var(--border)] p-5 text-center transition ${c.soon ? "cursor-not-allowed opacity-60" : `hover:bg-[var(--surface-2)] ${brand === "instagram" ? "hover:border-pink-400" : "hover:border-blue-400"}`}`}
      onClick={() => {
        onClose();
        c.onPick?.();
      }}
    >
      {c.soon && <span className="chip absolute left-2 top-2 bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300">{hasPlatform(brand) ? "قريبًا" : "مقفلة"}</span>}
      <BrandTile brand={brand} />
      <b className="font-display">{name}</b>
      <span className="muted text-xs">{c.soon ?? c.desc}</span>
    </button>
  );
  };
  return (
    <Modal open={open} onClose={onClose} title={title} center>
      {loading || single ? <Spinner /> : (
        <div className="grid gap-3 sm:grid-cols-2">
          {tile("instagram", "إنستقرام", instagram)}
          {tile("facebook", "فيسبوك", facebook)}
        </div>
      )}
    </Modal>
  );
}

/** A small platform logo beside an item's name. */
export function PlatformMark({ platform, size = 16 }: { platform: "instagram" | "facebook"; size?: number }) {
  return platform === "facebook" ? <FacebookLogo size={size} /> : <InstagramLogo size={size} />;
}
