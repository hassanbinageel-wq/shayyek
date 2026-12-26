/**
 * The latest «تحقق أنك إنسان» (Cloudflare Turnstile) token. The box on the page sets it; `api()` sends it with the
 * sign-up / login / password-reset requests and uses it up (each token works once), which resets the box for the next.
 */
let token: string | null = null;
const resets = new Set<() => void>();
export const setTurnstileToken = (t: string | null) => {
  token = t;
};
export function takeTurnstileToken(): string | null {
  const t = token;
  token = null;
  if (t) resets.forEach((f) => f());
  return t;
}
export function onTurnstileUsed(f: () => void): () => void {
  resets.add(f);
  return () => resets.delete(f);
}
/** The requests the server may ask the check for. */
export const needsHumanCheck = (path: string) => path.startsWith("/api/auth/register") || path.startsWith("/api/auth/forgot") || path.startsWith("/api/auth/login");
