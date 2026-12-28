/** «عجلة الحظ»: a prize wheel in the brand's colours with its pointer (the 🎡 emoji is a fairground wheel). */
export function WheelIcon({ size = 28, className = "" }: { size?: number; className?: string }) {
  return (
    <svg viewBox="0 0 32 32" width={size} height={size} aria-hidden className={`inline-block shrink-0 ${className}`}>
      <g stroke="#fff" strokeWidth="1.3" strokeLinejoin="round">
        <path fill="#7c3aed" d="M16 17.5L9.15 5.64A13.7 13.7 0 0 1 22.85 5.64Z" />
        <path fill="#c026d3" d="M16 17.5L22.85 5.64A13.7 13.7 0 0 1 29.70 17.50Z" />
        <path fill="#f97316" d="M16 17.5L29.70 17.50A13.7 13.7 0 0 1 22.85 29.36Z" />
        <path fill="#7c3aed" d="M16 17.5L22.85 29.36A13.7 13.7 0 0 1 9.15 29.36Z" />
        <path fill="#c026d3" d="M16 17.5L9.15 29.36A13.7 13.7 0 0 1 2.30 17.50Z" />
        <path fill="#f97316" d="M16 17.5L2.30 17.50A13.7 13.7 0 0 1 9.15 5.64Z" />
      </g>
      <circle cx="16" cy="17.5" r="4" fill="#fff" />
      <path d="M14.8 15.5v4l3.3-2z" fill="#7c3aed" />
      <path d="M12.2 1h7.6L16 8.2z" fill="#17132b" stroke="#fff" strokeWidth="1.2" strokeLinejoin="round" />
    </svg>
  );
}
