import { beforeEach, describe, expect, it } from "vitest";
import { cacheGen, changesPages, clearCache, readCache, writeCache } from "../src/web/lib/cache";

describe("what a page showed last", () => {
  beforeEach(() => clearCache());
  it("is kept for a while, and gone after a save or signing out", () => {
    writeCache("a", [1], cacheGen(), 1000);
    expect(readCache("a", 2000)).toEqual([1]);
    expect(readCache("a", 1000 + 11 * 60_000)).toBeUndefined();
    expect(readCache(undefined)).toBeUndefined();
    clearCache();
    expect(readCache("a", 2000)).toBeUndefined();
  });
  it("does not keep an answer asked for before a save (or by the person who just signed out), nor a failed one", () => {
    const asked = cacheGen();
    clearCache();
    writeCache("a", [1], asked);
    writeCache("b", null, cacheGen());
    expect(readCache("a")).toBeUndefined();
    expect(readCache("b")).toBeUndefined();
  });
  it("only real saves empty it", () => {
    expect(changesPages("POST", "/api/campaigns")).toBe(true);
    expect(changesPages("DELETE", "/api/templates/1")).toBe(true);
    expect(changesPages("GET", "/api/campaigns")).toBe(false);
    expect(changesPages("POST", "/api/presence")).toBe(false);
  });
});
