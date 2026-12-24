/**
 * «عجلة الحظ» slice names run along the radius (from the hub to the edge), so a long name has the slice's whole
 * length instead of spilling into its neighbours. A long name breaks into two lines, and the type shrinks to fit.
 */
export function labelLines(label: string): string[] {
  const t = label.trim();
  const words = t.split(/\s+/);
  if (t.length <= 13 || words.length < 2) return [t];
  // the break that leaves the two lines closest in length
  let best = 1;
  let diff = Infinity;
  for (let k = 1; k < words.length; k++) {
    const d = Math.abs(words.slice(0, k).join(" ").length - words.slice(k).join(" ").length);
    if (d < diff) [best, diff] = [k, d];
  }
  return [words.slice(0, best).join(" "), words.slice(best).join(" ")];
}

/** Font size as a share of the wheel's radius: about 62% of the radius is room for the text. */
export function labelSize(lines: string[]): number {
  const longest = Math.max(1, ...lines.map((s) => s.length));
  return Math.min(0.11, 0.62 / (longest * 0.56));
}

/** The angle (degrees, 0 = pointing right, clockwise) a name is drawn at, turned over on the left half so it reads upright. */
export function labelAngle(midRadians: number): number {
  const deg = (midRadians * 180) / Math.PI;
  return Math.cos(midRadians) < -1e-6 ? deg + 180 : deg;
}
