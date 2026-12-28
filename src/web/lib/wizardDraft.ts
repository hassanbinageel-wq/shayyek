import { me } from "./me";

/**
 * An automation being written is kept on this device until it is saved: leaving the page (or the app closing) must not
 * lose it. One draft per login and automation, so a second login on the same device never sees another one's text.
 */
export interface WizardDraft<F = unknown> {
  form: F;
  mode: string;
  step: number;
  /** The automation it was already saved as while writing (a later save updates it instead of adding another). */
  savedId: number | null;
  /** The saved version the edit started from: a draft over an older version is dropped. */
  base: number | null;
  at: number;
}

const PREFIX = "shayyek.draft:";
const KEEP_MS = 7 * 86_400_000;
const keyOf = (id: number | null, user = me.username) => `${PREFIX}${user}:${id ?? "new"}`;

export function readDraft<F>(id: number | null, base: number | null = null): WizardDraft<F> | null {
  if (!me.username) return null;
  try {
    const d = JSON.parse(localStorage.getItem(keyOf(id)) ?? "null") as WizardDraft<F> | null;
    if (!d?.form || typeof d.at !== "number") return null;
    if (Date.now() - d.at > KEEP_MS || (id && d.base !== base)) {
      clearDraft(id);
      return null;
    }
    return d;
  } catch {
    return null;
  }
}
export function writeDraft<F>(id: number | null, d: Omit<WizardDraft<F>, "at">): void {
  if (!me.username) return;
  try {
    localStorage.setItem(keyOf(id), JSON.stringify({ ...d, at: Date.now() }));
  } catch {
    /* storage blocked or full: the page works as before */
  }
}
export function clearDraft(id: number | null): void {
  try {
    localStorage.removeItem(keyOf(id));
  } catch {
    /* ignore */
  }
}
/** Signing out on purpose: nothing written stays on the device for the next person. */
export function clearAllDrafts(): void {
  try {
    for (const k of Object.keys(localStorage)) if (k.startsWith(PREFIX)) localStorage.removeItem(k);
  } catch {
    /* ignore */
  }
}
