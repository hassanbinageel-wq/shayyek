import { api } from "../api";

/**
 * Tells the server the app is open in front of the customer: «here» right away and about once a minute while
 * the page is visible, «left» when it is hidden or closed. The owner's customer list shows who is online now.
 * Returns a function that stops it.
 */
export function startPresence(): () => void {
  let timer: ReturnType<typeof setInterval> | null = null;
  const send = (state: "here" | "left") => void api("/api/presence", { body: { state }, keepalive: state === "left" }).catch(() => undefined);
  const visible = () => {
    send("here");
    if (!timer) timer = setInterval(() => send("here"), 60_000);
  };
  const hidden = () => {
    if (timer) clearInterval(timer);
    timer = null;
    send("left");
  };
  const onVis = () => (document.hidden ? hidden() : visible());
  document.addEventListener("visibilitychange", onVis);
  window.addEventListener("pagehide", hidden);
  if (!document.hidden) visible();
  return () => {
    document.removeEventListener("visibilitychange", onVis);
    window.removeEventListener("pagehide", hidden);
    if (timer) clearInterval(timer);
  };
}
