import { beforeEach, describe, expect, it } from "vitest";
import { DB, MockMeta, resetDb, seedAccount } from "./helpers";
import { refreshMediaThumb, THUMB_REFRESH_GAP_MS } from "../src/worker/services/media";

const now = 1_800_000_000_000;
async function cache(accountId: number, mediaId: string, kind: "media" | "story", url: string, fetchedAt: number) {
  await DB.prepare("INSERT INTO media_cache (account_id, media_id, kind, thumbnail_url, fetched_at) VALUES (?, ?, ?, ?, ?)").bind(accountId, mediaId, kind, url, fetchedAt).run();
}

describe("expired post image links", () => {
  let acc = 0;
  let meta: MockMeta;
  beforeEach(async () => {
    await resetDb();
    acc = await seedAccount();
    meta = new MockMeta();
    meta.media["111"] = { id: "111", media_type: "IMAGE", media_url: "https://cdn.example/new.jpg" } as any;
    meta.media["222"] = { id: "222", media_type: "VIDEO", thumbnail_url: "https://cdn.example/cover.jpg", media_url: "https://cdn.example/v.mp4" } as any;
  });
  const get = (id: string) => meta.getMedia("t", id);

  it("asks Meta for a fresh link and stores it", async () => {
    await cache(acc, "111", "media", "https://cdn.example/old.jpg", now - THUMB_REFRESH_GAP_MS - 1);
    await cache(acc, "222", "media", "https://cdn.example/old2.jpg", 0);
    expect(await refreshMediaThumb(DB, acc, "111", get, now)).toEqual({ url: "https://cdn.example/new.jpg", refreshed: true });
    expect((await refreshMediaThumb(DB, acc, "222", get, now)).url).toBe("https://cdn.example/cover.jpg"); // a video shows its cover, never the video
    const row = await DB.prepare("SELECT thumbnail_url, fetched_at FROM media_cache WHERE media_id = '111'").first<any>();
    expect(row).toEqual({ thumbnail_url: "https://cdn.example/new.jpg", fetched_at: now });
  });

  it("asks Meta at most once every 10 minutes per post", async () => {
    await cache(acc, "111", "media", "https://cdn.example/old.jpg", now - 60_000);
    expect(await refreshMediaThumb(DB, acc, "111", get, now)).toEqual({ url: "https://cdn.example/old.jpg", refreshed: false });
    expect(meta.calls.filter((c) => c.kind === "get_media")).toHaveLength(0);
  });

  it("never looks up a post the account does not have, nor a story", async () => {
    await cache(acc, "333", "story", "https://cdn.example/s.jpg", 0);
    expect(await refreshMediaThumb(DB, acc, "111", get, now)).toEqual({ url: null, refreshed: false });
    expect(await refreshMediaThumb(DB, acc, "333", get, now)).toEqual({ url: null, refreshed: false });
    expect(await refreshMediaThumb(DB, acc + 999, "111", get, now)).toEqual({ url: null, refreshed: false }); // another customer's account
    expect(meta.calls.filter((c) => c.kind === "get_media")).toHaveLength(0);
  });

  it("a deleted post gives no link and is not asked again right away", async () => {
    await cache(acc, "444", "media", "https://cdn.example/gone.jpg", 0);
    expect(await refreshMediaThumb(DB, acc, "444", get, now)).toEqual({ url: null, refreshed: false });
    await refreshMediaThumb(DB, acc, "444", get, now + 1000);
    expect(meta.calls.filter((c) => c.kind === "get_media")).toHaveLength(1);
  });
});
