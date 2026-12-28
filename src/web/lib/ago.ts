/** How long ago, for lists: "قبل 10 دقائق", "أمس", then the short date. */
export function agoText(ms: number | null | undefined, now = Date.now(), tz = "Asia/Riyadh"): string {
  if (!ms) return "—";
  const min = Math.floor((now - ms) / 60_000);
  if (min < 1) return "الآن";
  const f = new Intl.RelativeTimeFormat("ar-u-nu-latn", { numeric: "auto" });
  if (min < 60) return f.format(-min, "minute");
  if (min < 24 * 60) return f.format(-Math.floor(min / 60), "hour");
  if (min < 7 * 24 * 60) return f.format(-Math.floor(min / 1440), "day");
  const d = new Date(ms);
  return new Intl.DateTimeFormat("ar-SA-u-ca-gregory-nu-latn", { timeZone: tz, day: "numeric", month: "long", ...(d.getUTCFullYear() !== new Date(now).getUTCFullYear() ? { year: "numeric" } : {}) }).format(d);
}
