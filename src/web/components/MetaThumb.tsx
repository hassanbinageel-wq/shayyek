import { useEffect, useState, type ImgHTMLAttributes } from "react";
import { api } from "../api";

// One refresh per post per page load, shared by every image of that post.
const fresh = new Map<string, Promise<string | null>>();
function refreshed(mediaId: string): Promise<string | null> {
  let p = fresh.get(mediaId);
  if (!p) {
    p = api<{ url: string | null }>(`/api/media/${encodeURIComponent(mediaId)}/thumb`, { body: {} }).then((r) => r.url ?? null, () => null);
    fresh.set(mediaId, p);
  }
  return p;
}

/**
 * A post's image from Meta. Meta's image links expire after some days: when one fails to load,
 * a fresh link is asked for once; if none comes, the image is hidden (the card's background shows instead).
 */
export function MetaThumb({ src, mediaId, ...rest }: { src?: string | null; mediaId?: string | null } & Omit<ImgHTMLAttributes<HTMLImageElement>, "src">) {
  const [url, setUrl] = useState<string | null>(src ?? null);
  const [tried, setTried] = useState(false);
  useEffect(() => {
    setUrl(src ?? null);
    setTried(false);
  }, [src]);
  if (!url) return null;
  return (
    <img
      {...rest}
      src={url}
      referrerPolicy="no-referrer"
      onError={() => {
        if (tried || !mediaId) return setUrl(null);
        setTried(true);
        refreshed(mediaId).then((u) => setUrl(u && u !== url ? u : null));
      }}
    />
  );
}
