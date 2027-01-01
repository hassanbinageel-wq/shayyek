import { describe, expect, it } from "vitest";
import { DEFAULT_VIDEO, VIDEO_MODELS, videoTheme } from "../src/shared/drawvideo";
import { makeScene } from "../src/web/lib/stage";
import { lineUp, people, type SceneInput } from "../src/web/lib/stage/kit";
import { railLength } from "../src/web/lib/stage/reel";
import { wallSteps } from "../src/web/lib/stage/wall";

describe("the winner videos", () => {
  const input = (count: number, total = count, wide = false): SceneInput => ({
    W: wide ? 1920 : 1080, H: wide ? 1080 : 1920, wide, theme: videoTheme(DEFAULT_VIDEO), names: Array.from({ length: count }, (_, i) => `u${i}`), total,
    winner: "u0", comment: null, title: "الفائز الأول", drawName: "سحب", footer: "", plain: false, seed: 3,
  });
  it("the winner always sits where the motion stops, with any number of people", () => {
    for (const n of [0, 1, 2, 3, 5, 50, 71, 72, 400])
      for (const seed of [0, 1, 2, 9, 123]) {
        const list = lineUp(Array.from({ length: n }, (_, i) => `u${i}`), "u0", 72, 47, seed);
        expect(list).toHaveLength(72);
        expect(list[47]).toBe("u0");
        expect(list.every(Boolean)).toBe(true);
        if (n >= 72) expect(new Set(list).size).toBe(72); // enough people: nobody twice
      }
  });
  it("runs from start to end for one person as for 130,000, tall and wide, with sounds inside the film", () => {
    for (const model of VIDEO_MODELS)
      for (const wide of [false, true])
        for (const [n, total] of [[0, 1], [1, 1], [2, 2], [5, 5], [7, 7], [240, 240], [400, 130_000], [2100, 130_000]]) {
          const s = makeScene(model, input(n, total, wide));
          expect(s.reveal).toBeGreaterThan(1.5);
          expect(s.end - s.reveal).toBeGreaterThan(4);
          expect(s.end).toBeLessThan(16);
          expect(s.cues.filter((c) => c[1] === "win")).toHaveLength(1);
          for (const c of s.cues) expect(c[0] >= 0 && c[0] < s.end).toBe(true);
        }
  });
  it("the number goes down only through steps below the draw's own count", () => {
    expect(wallSteps(2100)).toEqual([2100, 1000, 300, 100, 20, 6]);
    expect(wallSteps(240)).toEqual([240, 100, 20, 6]);
    expect(wallSteps(5)).toEqual([5]);
    expect(wallSteps(1)).toEqual([1]);
  });
  it("the yellow marker gets thinner the more people take part, and never disappears", () => {
    const l = [1, 20, 240, 5_000, 130_000, 5_000_000].map((n) => railLength(n, 660));
    for (let i = 2; i < 5; i++) expect(l[i]).toBeLessThan(l[i - 1]);
    expect(Math.min(...l)).toBeGreaterThan(12);
  });
  it("counts people in proper Arabic", () => {
    expect([1, 2, 7, 240, 128450].map(people)).toEqual(["مشارك واحد", "مشاركين اثنين", "7 مشاركين", "240 مشارك", "128,450 مشارك"]);
  });
});
