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

/** WhatsApp logo (green circle with the white phone bubble). */
export function WhatsAppLogo({ size = 30 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden>
      <circle cx="12" cy="12" r="12" fill="#25D366" />
      <path fill="#fff" d="M17.47 14.38c-.3-.15-1.75-.86-2.02-.96-.27-.1-.47-.15-.67.15-.2.3-.77.96-.94 1.16-.17.2-.35.22-.64.07-.3-.15-1.25-.46-2.38-1.47-.88-.79-1.47-1.76-1.65-2.05-.17-.3-.02-.46.13-.6.13-.13.3-.35.45-.52.15-.17.2-.3.3-.5.1-.2.05-.37-.02-.52-.07-.15-.67-1.6-.92-2.2-.24-.58-.49-.5-.67-.5h-.57c-.2 0-.52.07-.79.37-.27.3-1.04 1.02-1.04 2.48s1.06 2.88 1.21 3.08c.15.2 2.1 3.2 5.08 4.49.71.31 1.26.49 1.7.63.71.23 1.36.2 1.87.12.57-.09 1.75-.72 2-1.41.25-.69.25-1.28.17-1.41-.07-.12-.27-.2-.57-.35M12.05 21.5h-.01a9.4 9.4 0 0 1-4.79-1.31l-.34-.2-3.56.93.95-3.47-.22-.36a9.4 9.4 0 0 1-1.44-5.02c0-5.2 4.23-9.43 9.44-9.43 2.52 0 4.89.98 6.67 2.77a9.37 9.37 0 0 1 2.76 6.67c0 5.2-4.24 9.43-9.44 9.43" />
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
