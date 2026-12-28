/** «عجلة الحظ»: a prize wheel with its pointer, in colour (the 🎡 emoji is a fairground wheel, not a wheel of fortune). */
export function WheelIcon({ size = 28, className = "" }: { size?: number; className?: string }) {
  return (
    <svg viewBox="0 0 32 32" width={size} height={size} aria-hidden className={`inline-block shrink-0 ${className}`}>
      <circle cx="16" cy="17.5" r="13.5" fill="#4c1d95" />
      <g stroke="#fff" strokeWidth="0.9" strokeLinejoin="round">
        <path fill="#7c3aed" d="M16 17.5L11.71 7.15A11.2 11.2 0 0 1 20.29 7.15Z" />
        <path fill="#f59e0b" d="M16 17.5L20.29 7.15A11.2 11.2 0 0 1 26.35 13.21Z" />
        <path fill="#ec4899" d="M16 17.5L26.35 13.21A11.2 11.2 0 0 1 26.35 21.79Z" />
        <path fill="#38bdf8" d="M16 17.5L26.35 21.79A11.2 11.2 0 0 1 20.29 27.85Z" />
        <path fill="#7c3aed" d="M16 17.5L20.29 27.85A11.2 11.2 0 0 1 11.71 27.85Z" />
        <path fill="#f59e0b" d="M16 17.5L11.71 27.85A11.2 11.2 0 0 1 5.65 21.79Z" />
        <path fill="#ec4899" d="M16 17.5L5.65 21.79A11.2 11.2 0 0 1 5.65 13.21Z" />
        <path fill="#38bdf8" d="M16 17.5L5.65 13.21A11.2 11.2 0 0 1 11.71 7.15Z" />
      </g>
      <circle cx="16" cy="17.5" r="3.6" fill="#fff" />
      <circle cx="16" cy="17.5" r="1.7" fill="#4c1d95" />
      <path d="M12.4 1.6h7.2a.9.9 0 0 1 .8 1.3L16.800 9.600a.9.9 0 0 1-1.600 0L11.600 2.900a.9.9 0 0 1 .8-1.300z" fill="#f43f5e" stroke="#fff" strokeWidth="1.200" strokeLinejoin="round" />
    </svg>
  );
}
