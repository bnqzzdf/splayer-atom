
import { coreLog } from "@main/utils/logger";
import { store } from "@main/store";
import {
  getCachedTTML,
  setCachedTTML,
  type Platform as TtmlPlatform,
} from "@main/database/lyricTtmlCache";

const TIMEOUT_MS = 8000;

const inflight = new Map<string, Promise<string | null>>();

const doFetch = async (platform: TtmlPlatform, id: string): Promise<string | null> => {
  if (!store.get("lyric.enableOnlineTTMLLyric")) return null;

  const cached = getCachedTTML(platform, id);
  if (cached !== "miss") return cached;

  const tmpl = store.get("lyric.amllDbServer");
  if (!tmpl || !tmpl.includes("%p") || !tmpl.includes("%s")) return null;

  const path = platform === "netease" ? "ncm-lyrics" : "qq-lyrics";
  const url = tmpl.replace("%p", path).replace("%s", encodeURIComponent(id));

  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (res.status === 200) {
      const content = await res.text();
      if (!content.trim()) {
        setCachedTTML(platform, id, null);
        return null;
      }
      setCachedTTML(platform, id, content);
      return content;
    }
    if (res.status === 404) {
      setCachedTTML(platform, id, null);
      return null;
    }
    coreLog.warn(`[ttml] ${platform}:${id} HTTP ${res.status}`);
    return null;
  } catch (err) {
    coreLog.warn(`[ttml] ${platform}:${id} fetch failed:`, err);
    return null;
  }
};

const fetchOne = (platform: TtmlPlatform, id: string): Promise<string | null> => {
  const key = `${platform}:${id}`;
  const existing = inflight.get(key);
  if (existing) return existing;
  const promise = doFetch(platform, id).finally(() => inflight.delete(key));
  inflight.set(key, promise);
  return promise;
};

export const fetchTTML = async (
  platform: TtmlPlatform,
  ids: readonly string[],
): Promise<string | null> => {
  for (const id of ids) {
    if (!id) continue;
    const result = await fetchOne(platform, id);
    if (result) return result;
  }
  return null;
};

export const prefetchTTML = (platform: TtmlPlatform, ids: readonly string[]): void => {
  void fetchTTML(platform, ids);
};
