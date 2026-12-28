/**
 * A phone or tablet, also with «Request Desktop Site» on: the browser then calls itself a Mac or a Linux computer, but
 * the touch screen stays. No Mac has one; a Windows or ChromeOS laptop with one is still a computer.
 */
export function isHandheld(n: { userAgent: string; maxTouchPoints?: number }, coarse: boolean): boolean {
  const ua = n.userAgent;
  if (/Mobi|Android|iPhone|iPad|iPod/i.test(ua)) return true;
  if ((n.maxTouchPoints ?? 0) < 2 || /Windows|CrOS/i.test(ua)) return false;
  return /Macintosh/i.test(ua) || coarse;
}
