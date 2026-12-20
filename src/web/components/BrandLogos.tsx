import { useId } from "react";

/** Instagram glyph in the current gradient (shown on a light tile). */
export function InstagramLogo({ size = 30 }: { size?: number }) {
  const g = `ig${useId().replace(/:/g, "")}`;
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden>
      <defs>
        <radialGradient id={g} cx="0.28" cy="1.05" r="1.25">
          <stop offset="0" stopColor="#FFD600" />
          <stop offset=".22" stopColor="#FF7A00" />
          <stop offset=".48" stopColor="#FF0069" />
          <stop offset=".72" stopColor="#D300C5" />
          <stop offset="1" stopColor="#7638FA" />
        </radialGradient>
      </defs>
      <rect x="2.6" y="2.6" width="18.8" height="18.8" rx="5.6" fill="none" stroke={`url(#${g})`} strokeWidth="2.1" />
      <circle cx="12" cy="12" r="4.4" fill="none" stroke={`url(#${g})`} strokeWidth="2.1" />
      <circle cx="17.6" cy="6.4" r="1.35" fill={`url(#${g})`} />
    </svg>
  );
}

/** Facebook logo (blue circle with the white f). */
export function FacebookLogo({ size = 30 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden>
      <circle cx="12" cy="12" r="12" fill="#0866FF" />
      <path fill="#fff" d="M15.89 15.711l.673-3.667h-3.919v-1.297c0-.757.116-1.332.374-1.752.165-.27.394-.48.679-.622.416-.213.968-.309 1.675-.309.267 0 .514.003.733.009.268.007.483.019.653.036V4.784a8.68 8.68 0 0 0-1.141-.195 13.5 13.5 0 0 0-1.468-.103c-4.01 0-5.858 1.893-5.858 5.978v1.58H6.627v3.667h2.474v8.205c.94.22 1.92.336 2.927.336.493 0 .978-.03 1.457-.087v-8.454h2.405z" />
    </svg>
  );
}

/** WhatsApp's official logo: the green speech bubble with the white ring and phone (brand colors #1FAF38 → #60D669). */
export function WhatsAppLogo({ size = 30 }: { size?: number }) {
  const id = `wa${useId().replace(/:/g, "")}`;
  return (
    <svg width={size} height={size} viewBox="0 0 256 258" aria-hidden>
      <defs>
        <linearGradient id={`${id}g`} x1="50%" x2="50%" y1="100%" y2="0%">
          <stop offset="0%" stopColor="#1FAF38" />
          <stop offset="100%" stopColor="#60D669" />
        </linearGradient>
        <linearGradient id={`${id}w`} x1="50%" x2="50%" y1="100%" y2="0%">
          <stop offset="0%" stopColor="#F9F9F9" />
          <stop offset="100%" stopColor="#FFF" />
        </linearGradient>
      </defs>
      <path fill={`url(#${id}g)`} d="M5.463 127.456c-.006 21.677 5.658 42.843 16.428 61.499L4.433 252.697l65.232-17.104a123 123 0 0 0 58.8 14.97h.054c67.815 0 123.018-55.183 123.047-123.01c.013-32.867-12.775-63.773-36.009-87.025c-23.23-23.25-54.125-36.061-87.043-36.076c-67.823 0-123.022 55.18-123.05 123.004" />
      <path fill={`url(#${id}w)`} d="M1.07 127.416c-.007 22.457 5.86 44.38 17.014 63.704L0 257.147l67.571-17.717c18.618 10.151 39.58 15.503 60.91 15.511h.055c70.248 0 127.434-57.168 127.464-127.423c.012-34.048-13.236-66.065-37.3-90.15C194.633 13.286 162.633.014 128.536 0C58.276 0 1.099 57.16 1.071 127.416m40.24 60.376l-2.523-4.005c-10.606-16.864-16.204-36.352-16.196-56.363C22.614 69.029 70.138 21.52 128.576 21.52c28.3.012 54.896 11.044 74.9 31.06c20.003 20.018 31.01 46.628 31.003 74.93c-.026 58.395-47.551 105.91-105.943 105.91h-.042c-19.013-.01-37.66-5.116-53.922-14.765l-3.87-2.295l-40.098 10.513z" />
      <path fill="#FFF" d="M96.678 74.148c-2.386-5.303-4.897-5.41-7.166-5.503c-1.858-.08-3.982-.074-6.104-.074c-2.124 0-5.575.799-8.492 3.984c-2.92 3.188-11.148 10.892-11.148 26.561s11.413 30.813 13.004 32.94c1.593 2.123 22.033 35.307 54.405 48.073c26.904 10.609 32.379 8.499 38.218 7.967c5.84-.53 18.844-7.702 21.497-15.139c2.655-7.436 2.655-13.81 1.859-15.142c-.796-1.327-2.92-2.124-6.105-3.716s-18.844-9.298-21.763-10.361c-2.92-1.062-5.043-1.592-7.167 1.597c-2.124 3.184-8.223 10.356-10.082 12.48c-1.857 2.129-3.716 2.394-6.9.801c-3.187-1.598-13.444-4.957-25.613-15.806c-9.468-8.442-15.86-18.867-17.718-22.056c-1.858-3.184-.199-4.91 1.398-6.497c1.431-1.427 3.186-3.719 4.78-5.578c1.588-1.86 2.118-3.187 3.18-5.311c1.063-2.126.531-3.986-.264-5.579c-.798-1.593-6.987-17.343-9.819-23.64" />
    </svg>
  );
}

/** The logo on its light tile (Connection, platform choice, headers). */
export function BrandTile({ brand, size = 48 }: { brand: "instagram" | "facebook" | "whatsapp"; size?: number }) {
  const inner = Math.round(size * 0.62);
  return (
    <span
      className={`grid shrink-0 place-items-center ${brand === "instagram" ? "bg-[#fdf0f7] dark:bg-pink-500/15" : brand === "whatsapp" ? "bg-[#e9f9ef] dark:bg-emerald-500/15" : "bg-[#eaf1ff] dark:bg-blue-500/15"}`}
      style={{ width: size, height: size, borderRadius: Math.round(size * 0.3) }}
      aria-hidden
    >
      {brand === "instagram" ? <InstagramLogo size={inner} /> : brand === "whatsapp" ? <WhatsAppLogo size={inner} /> : <FacebookLogo size={inner} />}
    </span>
  );
}
