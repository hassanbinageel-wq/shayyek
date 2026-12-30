import { useState } from "react";
import { PHONE_COUNTRIES, detectTyped, normalizePhone, otherCountryFit, phoneCountry, phoneHint } from "../../shared/phone";
import { api } from "../api";
import { Alert, Card, Modal, toast, useAsync } from "./ui";

/** Country code picker + local number. Calls onChange with the E.164 number, or null while it isn't valid. */
export function PhoneInput({ initial, onChange, autoFocus }: { initial?: string | null; onChange: (e164: string | null) => void; autoFocus?: boolean }) {
  const start = phoneCountry(initial);
  const [dial, setDial] = useState(start?.dial ?? "966");
  const [local, setLocal] = useState(start && initial ? initial.slice(1 + start.dial.length) : "");
  const [touched, setTouched] = useState(false);
  const update = (d0: string, l0: string) => {
    // A number typed or pasted with its code (+967 77…) switches the country by itself.
    const found = detectTyped(d0, l0);
    const d = found?.dial ?? d0;
    const l = found ? found.local : l0;
    setDial(d);
    setLocal(l);
    onChange(normalizePhone(d, l));
  };
  const bad = touched && local.trim() !== "" && !normalizePhone(dial, local);
  const other = local.trim() ? otherCountryFit(dial, local) : null;
  return (
    <div className="space-y-1">
      <div className="flex gap-2" dir="ltr">
        <select className="input shrink-0 px-2" style={{ width: "8.5rem" }} value={dial} onChange={(e) => update(e.target.value, local)} aria-label="مفتاح الدولة">
          {PHONE_COUNTRIES.map((c) => (
            <option key={c.iso} value={c.dial}>
              {c.flag} +{c.dial} {c.name}
            </option>
          ))}
        </select>
        <input
          className="input min-w-0 flex-1" style={{ width: "auto" }}
          type="tel"
          inputMode="tel"
          autoComplete="tel-national"
          autoFocus={autoFocus}
          value={local}
          onChange={(e) => update(dial, e.target.value)}
          onBlur={() => setTouched(true)}
          placeholder={dial === "966" ? "5XXXXXXXX" : dial === "967" ? "7XXXXXXXX أو 05XXXXXX" : "رقم الجوال"}
          maxLength={20}
          required
          aria-label="رقم الجوال"
        />
      </div>
      {other ? (
        <button type="button" className="block text-sm font-semibold text-violet-700 underline dark:text-violet-300" onClick={() => update(other.dial, local)}>
          رقمك من {other.name}؟ اضغط هنا وغيّر المفتاح إلى +{other.dial} {other.flag}
        </button>
      ) : (
        bad && <span className="block text-sm text-red-600">الرقم غير صحيح — {phoneHint(dial)}، بدون صفر وبدون مفتاح الدولة (المفتاح مختار جنبه)</span>
      )}
    </div>
  );
}

const save = (phone: string) => api<{ ok: true; phone: string }>("/api/account/phone", { method: "PUT", body: { phone } });

/** Settings: the account holder's mobile number. */
export function AccountPhoneCard({ bare, onDone }: { bare?: boolean; onDone?: () => void } = {}) {
  const { data, reload } = useAsync(() => api<{ phone: string | null }>("/api/account/phone"), []);
  const [editing, setEditing] = useState(!!bare);
  const [value, setValue] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (!data) return null;
  const submit = async () => {
    if (!value) return toast("اكتب رقم جوال صحيح", "bad");
    setBusy(true);
    try {
      await save(value);
      toast("حُفظ رقم الجوال ✅");
      setEditing(false);
      reload();
      onDone?.();
    } catch (e: any) {
      toast(e.message, "bad");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card title="📱 رقم الجوال" className="h-full" bare={bare}>
      <div className="space-y-3 text-sm">
        {data.phone && !editing ? (
          <>
            <p>
              رقمك: <b dir="ltr">{phoneCountry(data.phone)?.flag} {data.phone}</b>
            </p>
            <button className="btn btn-ghost text-sm" onClick={() => { setEditing(true); setValue(null); }}>تغيير الرقم</button>
          </>
        ) : (
          <>
            <p className="muted">نتواصل معك عليه بخصوص حسابك فقط.</p>
            <PhoneInput initial={data.phone} onChange={setValue} />
            <div className="flex gap-2">
              <button className="btn btn-primary text-sm" disabled={busy || !value} onClick={submit}>{busy ? "…" : "حفظ"}</button>
              {data.phone && !bare && <button className="btn btn-ghost text-sm" onClick={() => setEditing(false)}>إلغاء</button>}
            </div>
          </>
        )}
      </div>
    </Card>
  );
}

const LATER_KEY = "phone_prompt_later";

/** Accounts made before the number was asked: asked once after login ("لاحقًا" hides it for a day). */
export function PhonePrompt({ onDone }: { onDone: () => void }) {
  const later = Number(localStorage.getItem(LATER_KEY) || 0);
  const [open, setOpen] = useState(Date.now() - later > 86_400_000);
  const [value, setValue] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const close = () => {
    localStorage.setItem(LATER_KEY, String(Date.now()));
    setOpen(false);
  };
  const submit = async () => {
    if (!value) return toast("اكتب رقم جوال صحيح", "bad");
    setBusy(true);
    try {
      await save(value);
      toast("شكرًا، حُفظ رقمك ✅");
      setOpen(false);
      onDone();
    } catch (e: any) {
      toast(e.message, "bad");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal open={open} onClose={close} title="📱 أضف رقم جوالك" center>
      <div className="space-y-3 text-sm">
        <Alert tone="info">نطلب رقم جوالك للتواصل معك بخصوص حسابك وتحديد طرق الدفع المتاحة لك.</Alert>
        <PhoneInput onChange={setValue} autoFocus />
        <div className="flex gap-2">
          <button className="btn btn-primary flex-1" disabled={busy || !value} onClick={submit}>{busy ? "…" : "حفظ"}</button>
          <button className="btn btn-ghost" onClick={close}>لاحقًا</button>
        </div>
      </div>
    </Modal>
  );
}
