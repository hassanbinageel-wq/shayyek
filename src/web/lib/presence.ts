import { api } from "../api";
import { APP_VERSION, isNative } from "../platform";
import { isHandheld } from "./device";

/**
 * Tells the server the app is open in front of the customer: «here» right away and about once a minute while
 * the page is visible, «left» when the page is closed. A page that only went to the background (another window
 * on top, a screenshot tool, a quick switch) counts as left only if it stays hidden for a while on a computer —
 * browsers there report a window behind another one as hidden. The owner's customer list shows who is online now.
 * Returns a function that stops it.
 */
const HANDHELD = isHandheld(navigator, !!globalThis.matchMedia?.("(pointer: coarse)").matches);
// Only a computer needs the wait: on a phone or in the app, a hidden page means the customer really left it.
const HIDDEN_GRACE_MS = HANDHELD ? 0 : 45_000;

export function startPresence(): () => void {
  let beat: ReturnType<typeof setInterval> | null = null;
  let leaving: ReturnType<typeof setTimeout> | null = null;
  // The phone app also says which version it is (the site is always the latest).
  const send = (state: "here" | "left") => void api("/api/presence", { body: { state, ...(isNative ? { version: APP_VERSION } : { mobile: HANDHELD }) }, keepalive: state === "left" }).catch(() => undefined);
  const visible = () => {
    if (leaving) clearTimeout(leaving);
    leaving = null;
    send("here");
    if (!beat) beat = setInterval(() => send("here"), 60_000);
  };
  const hidden = () => {
    if (beat) clearInterval(beat);
    beat = null;
    if (!HIDDEN_GRACE_MS) send("left");
    else if (!leaving) leaving = setTimeout(() => { leaving = null; send("left"); }, HIDDEN_GRACE_MS);
  };
  const closed = () => {
    if (beat) clearInterval(beat);
    if (leaving) clearTimeout(leaving);
    beat = leaving = null;
    send("left");
  };
  const onVis = () => (document.hidden ? hidden() : visible());
  document.addEventListener("visibilitychange", onVis);
  window.addEventListener("pagehide", closed);
  if (!document.hidden) visible();
  return () => {
    document.removeEventListener("visibilitychange", onVis);
    window.removeEventListener("pagehide", closed);
    if (beat) clearInterval(beat);
    if (leaving) clearTimeout(leaving);
  };
}
