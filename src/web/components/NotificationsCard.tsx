import { useEffect, useState, type ReactNode } from "react";
import { askConfirm } from "./Confirm";
import { api } from "../api";
import { Alert, Field, Modal, SettingGroup, SettingRow, Spinner, Toggle, toast } from "./ui";
import { Icon } from "./Icon";

/**
 * Telegram notifications: the owner creates a bot with @BotFather, pastes its token here (stored encrypted on the
 * server, never shown again), sends /start to the bot, then taps "detect" so the server learns the chat id.
 */
function useTelegram() {
  const [s, setS] = useState<any>(null);
  const [hasToken, setHasToken] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api("/api/notifications")
      .then((r) => {
        setS(r.settings);
        setHasToken(r.has_token);
      })
      .catch((e) => toast(e.message, "bad"));
  }, []);

  const save = async (patch: Record<string, unknown>, msg = "تم الحفظ") => {
    setBusy(true);
    try {
      const r = await api("/api/notifications", { method: "PUT", body: patch });
      setS(r.settings);
      setHasToken(r.has_token);
      toast(msg);
      return true;
    } catch (e: any) {
      toast(e.message, "bad");
      return false;
    } finally {
      setBusy(false);
    }
  };
  const run = async (path: string, body: unknown, msg: string) => {
    setBusy(true);
    try {
      const r = await api(path, { body });
      if (r.settings) setS(r.settings);
      toast(r.name ? `${msg} (${r.name})` : msg);
    } catch (e: any) {
      toast(e.message, "bad");
    } finally {
      setBusy(false);
    }
  };
  const ready = hasToken && !!s?.chat_id;
  return { s, hasToken, busy, save, run, ready, on: ready && !!s?.enabled };
}
type Telegram = ReturnType<typeof useTelegram>;

/** Settings ← الإشعارات: the bot, and what it tells about. `device` is this device's own group, above the bot's. */
export function TelegramSettings({ device }: { device: ReactNode }) {
  const tg = useTelegram();
  const { s, hasToken, busy, save, ready, on } = tg;
  const [open, setOpen] = useState(false);
  return (
    <>
      <div className="min-w-0 space-y-4">
        {device}
        <SettingGroup title="✈️ تيليجرام">
          {!s ? <Spinner /> : (
            <>
              {hasToken && <Toggle checked={!!s.enabled} onChange={(v) => save({ enabled: v })} label="تفعيل تيليجرام" description={ready ? "البوت مضبوط" : "باقي تحدّد المحادثة من إعدادات البوت"} disabled={!ready || busy} />}
              <SettingRow label={hasToken ? "إعدادات البوت" : "اربط بوت تيليجرام"} hint={hasToken ? "المحادثة، رسالة تجريبية، إزالة البوت" : "مجاني، وتوصلك عليه التنبيهات والتقارير"}>
                <button className={`btn min-h-10 text-sm ${hasToken ? "btn-ghost" : "btn-primary"}`} onClick={() => setOpen(true)}>{hasToken ? "تعديل" : "ربط"}</button>
              </SettingRow>
            </>
          )}
        </SettingGroup>
      </div>
      <SettingGroup title="🔔 نبّهني لما">
        {!s ? <Spinner /> : (
          <>
            {!on && <div className="pb-3"><Alert tone="info">هذي التنبيهات توصلك على تيليجرام. {hasToken ? "فعّله أول من «تيليجرام»." : "اربط البوت أول وبعدها اختر منها."}</Alert></div>}
            <Toggle disabled={!on || busy} checked={on && !!s.alert_reauth} onChange={(v) => save({ alert_reauth: v })} label="انقطع ربط إنستقرام" description="حتى تعيد الربط بسرعة ولا تتوقف الردود" />
            <Toggle disabled={!on || busy} checked={on && !!s.alert_failures} onChange={(v) => save({ alert_failures: v })} label="فشلت عدة رسائل" description="3 رسائل أو أكثر خلال ساعة (مرة كل 3 ساعات كحد أقصى)" />
            <Toggle disabled={!on || busy} checked={on && s.alert_usage !== false} onChange={(v) => save({ alert_usage: v })} label="قرب الحد المجاني (80%)" description="تقديري، مرة كل 12 ساعة كحد أقصى" />
            <Toggle disabled={!on || busy} checked={on && s.alert_stock !== false} onChange={(v) => save({ alert_stock: v })} label="نفد منتج أو رجع للمخزون" description="للمنتجات اللي تروّج لها أتمتة شغّالة" />
            <Toggle disabled={!on || busy} checked={on && !!s.alert_spike} onChange={(v) => save({ alert_spike: v })} label="صار تفاعل كبير" description={`${s.spike_per_hour} شخص أو أكثر خلال ساعة`} />
            {on && s.alert_spike && (
              <SettingRow label="حد التفاعل الكبير" hint="عدد الأشخاص في الساعة">
                <input className="input !w-24" type="number" min={5} aria-label="حد التفاعل الكبير" defaultValue={s.spike_per_hour} onBlur={(e) => Number(e.target.value) !== s.spike_per_hour && save({ spike_per_hour: Number(e.target.value) })} />
              </SettingRow>
            )}
            <Toggle disabled={!on || busy} checked={on && !!s.notify_new_follower} onChange={(v) => save({ notify_new_follower: v })} label="جاني متابع جديد" description="رسالة عند كل متابع عبر الأتمتة (قد تكون كثيرة)" />
            <Toggle disabled={!on || busy} checked={on && !!s.notify_delivery} onChange={(v) => save({ notify_delivery: v })} label="استلم شخص المحتوى" description="رسالة عند كل تسليم (قد تكون كثيرة جدًا)" />
          </>
        )}
      </SettingGroup>
      {open && s && <BotModal tg={tg} onClose={() => setOpen(false)} />}
    </>
  );
}

/** Settings ← التقارير: the daily and weekly reports the bot sends. `openNotifications` leads to where it is set up. */
export function TelegramReports({ openNotifications }: { openNotifications: () => void }) {
  const { s, busy, save, run, on } = useTelegram();
  return (
    <SettingGroup title="✈️ تقارير تيليجرام">
      {!s ? <Spinner /> : (
        <>
          {!on && (
            <SettingRow label="تيليجرام مو مفعّل" hint="التقرير اليومي والأسبوعي يوصلونك عليه">
              <button className="btn btn-primary min-h-10 text-sm" onClick={openNotifications}>فعّله</button>
            </SettingRow>
          )}
          <Toggle disabled={!on || busy} checked={on && !!s.daily_report} onChange={(v) => save({ daily_report: v })} label="التقرير اليومي" description="آخر 24 ساعة: تعليقات، أشخاص، متابعون جدد، من استلم المحتوى، من ضغط الرابط، وأنشط الأتمتة" />
          <Toggle disabled={!on || busy} checked={on && s.weekly_report !== false} onChange={(v) => save({ weekly_report: v })} label="التقرير الأسبوعي" description="كل سبت: آخر 7 أيام مقابل اللي قبلها، المبيعات والربح، أفضل أتمتة وأفضل منشور" />
          {on && (s.daily_report || s.weekly_report !== false) && (
            <SettingRow label="ساعة الإرسال" hint="لليومي والأسبوعي">
              <select className="input !w-28" dir="ltr" aria-label="ساعة إرسال التقرير" disabled={busy} value={s.report_hour} onChange={(e) => save({ report_hour: Number(e.target.value) })}>
                {Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{String(h).padStart(2, "0")}:00</option>)}
              </select>
            </SettingRow>
          )}
          {on && (
            <SettingRow label="جرّب التقرير" hint="يوصلك الحين على تيليجرام">
              <button className="btn btn-ghost min-h-10 text-sm" disabled={busy} onClick={() => run("/api/notifications/test", { kind: "report" }, "أُرسل التقرير")}>أرسله الآن</button>
            </SettingRow>
          )}
        </>
      )}
    </SettingGroup>
  );
}

function BotModal({ tg: { hasToken, ready, busy, save, run }, onClose }: { tg: Telegram; onClose: () => void }) {
  const [token, setToken] = useState("");
  const remove = async () => {
    if (!(await askConfirm({ title: "إزالة بوت تيليجرام؟", message: "تتوقف الإشعارات والتقرير اليومي حتى تربط بوتًا من جديد.", confirmLabel: "إزالة البوت", danger: true }))) return;
    if (await save({ bot_token: "", enabled: false }, "أُزيل البوت")) onClose();
  };
  return (
    <Modal open onClose={onClose} title={hasToken ? "إعدادات بوت تيليجرام" : "ربط بوت تيليجرام"} center>
      {!hasToken ? (
        <div className="space-y-3">
          <Alert tone="info">
            الإشعارات تصلك عبر بوت تيليجرام خاص بك (مجاني):
            <br />1) افتح تيليجرام وابحث عن <b dir="ltr">@BotFather</b> ← أرسل <b dir="ltr">/newbot</b> واختر اسمًا للبوت.
            <br />2) سيعطيك «توكن» — انسخه والصقه هنا (يُحفظ مشفّرًا على الخادم ولا يظهر مرة أخرى، ولا ترسله لأي أحد).
            <br />3) افتح البوت الجديد واضغط <b>Start</b>، ثم ارجع واضغط «اكتشاف المحادثة».
          </Alert>
          <Field label="توكن البوت">
            <input className="input" dir="ltr" type="password" autoComplete="off" value={token} onChange={(e) => setToken(e.target.value.trim())} placeholder="123456789:AA..." />
          </Field>
          <button className="btn btn-primary" disabled={busy || !token} onClick={async () => { if (await save({ bot_token: token }, "تم حفظ التوكن")) setToken(""); }}>
            حفظ التوكن
          </button>
        </div>
      ) : (
        <div className="space-y-3">
          <Alert tone={ready ? "good" : "warn"}>{ready ? "البوت مضبوط ✅" : "لم تُحدَّد المحادثة بعد — افتح البوت واضغط Start ثم «اكتشاف المحادثة»."}</Alert>
          <div className="grid gap-2">
            <button className={`btn ${ready ? "btn-ghost" : "btn-primary"} text-sm`} disabled={busy} onClick={() => run("/api/notifications/detect", {}, "تم ربط المحادثة")}><Icon name="search" size={16} />اكتشاف المحادثة</button>
            <button className="btn btn-ghost text-sm" disabled={busy || !ready} onClick={() => run("/api/notifications/test", { kind: "test" }, "أُرسلت رسالة تجريبية")}><Icon name="send" size={16} />رسالة تجريبية</button>
            <button className="btn btn-ghost text-sm !text-red-600 dark:!text-red-400" disabled={busy} onClick={remove}>إزالة البوت</button>
          </div>
        </div>
      )}
    </Modal>
  );
}
