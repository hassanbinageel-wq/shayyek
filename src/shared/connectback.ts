/** How an Instagram connection attempt ended, carried back in the link: a fixed word, and the account it was about. */
const WHYS = ["expired", "canceled", "owned", "locked", "meta"] as const;
export type ConnectWhy = (typeof WHYS)[number];
const HANDLE = /^[A-Za-z0-9._]{1,30}$/;

export function connectBackQuery(ok: boolean, why?: ConnectWhy, account?: string | null): string {
  if (ok) return "status=ok";
  return `status=error${why ? `&why=${why}` : ""}${account && HANDLE.test(account) ? `&account=${account}` : ""}`;
}

/** Anyone can write a link, so only the known words and a well-formed Instagram username are read from it. */
export function readConnectBack(link: string): { status: "ok" | "error" | null; why: ConnectWhy | null; account: string | null } {
  const q = new URLSearchParams(link.split("?")[1] ?? "");
  const [status, why, account] = [q.get("status"), q.get("why"), q.get("account")];
  return {
    status: status === "ok" || status === "error" ? status : null,
    why: WHYS.find((w) => w === why) ?? null,
    account: account && HANDLE.test(account) ? account : null,
  };
}
