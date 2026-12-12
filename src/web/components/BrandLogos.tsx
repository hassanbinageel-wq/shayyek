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

/** The logo on its light tile (Connection, platform choice, headers). */
export function BrandTile({ brand, size = 48 }: { brand: "instagram" | "facebook"; size?: number }) {
  const inner = Math.round(size * 0.62);
  return (
    <span
      className={`grid shrink-0 place-items-center ${brand === "instagram" ? "bg-[#fdf0f7] dark:bg-pink-500/15" : "bg-[#eaf1ff] dark:bg-blue-500/15"}`}
      style={{ width: size, height: size, borderRadius: Math.round(size * 0.3) }}
      aria-hidden
    >
      {brand === "instagram" ? <InstagramLogo size={inner} /> : <FacebookLogo size={inner} />}
    </span>
  );
}
