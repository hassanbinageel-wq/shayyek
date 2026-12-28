/** «المزيد» on phones: up to four sections as big cards at the top, chosen and ordered by each login. */
export const MAX_PINS = 4;

/** Every section that can be in the menu (the home page is always in the bottom bar). */
export const MENU_PAGES = [
  "/campaigns", "/schedule", "/draws", "/inbox", "/quick-replies", "/store", "/analytics", "/templates", "/simulator", "/logs",
  "/connection", "/settings", "/staff", "/download", "/owner", "/owner-support", "/usage", "/subscription", "/support",
] as const;

export const defaultPins = (isOwner: boolean): string[] =>
  isOwner ? ["/owner", "/owner-support", "/campaigns", "/analytics"] : ["/campaigns", "/schedule", "/draws", "/quick-replies"];

/** The cards to show: the saved ones (null = the original), only sections this login can open here, never twice. */
export function visiblePins(saved: string[] | null | undefined, available: string[], isOwner: boolean): string[] {
  const own = [...new Set(saved ?? defaultPins(isOwner))].filter((p) => available.includes(p)).slice(0, MAX_PINS);
  // A staff login with none of these sections still gets a card: the first section it has.
  return own.length ? own : available.slice(0, 1);
}

/** What to save after editing: pins this device can't show (e.g. «تنزيل التطبيق» in the Google Play app) stay if there is room. */
export function pinsToSave(draft: string[], saved: string[] | null | undefined, available: string[], isOwner: boolean): string[] | null {
  const hidden = (saved ?? []).filter((p) => !available.includes(p) && !draft.includes(p));
  const next = [...draft, ...hidden].slice(0, MAX_PINS);
  return next.join() === visiblePins(null, available, isOwner).join() ? null : next;
}

/** A saved list as stored; anything unreadable counts as «the original order». */
export function parsePins(raw: string | null | undefined): string[] | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) ? v.filter((x): x is string => (MENU_PAGES as readonly unknown[]).includes(x)) : null;
  } catch {
    return null;
  }
}
