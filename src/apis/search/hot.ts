import type { Platform } from "@shared/types/platform";
import { neteaseCall } from "@/apis/netease";
import { qqmusicCall } from "@/apis/qqmusic";

export interface HotSearchItem {
  keyword: string;
  content?: string;
  iconUrl?: string;
  score?: number;
}

interface NeteaseHotDetailResp {
  data?: Array<{
    searchWord: string;
    score?: number;
    content?: string;
    iconUrl?: string;
    iconType?: number;
  }>;
}

interface QQMusicHotResp {
  code?: number;
  list?: Array<{ keyword?: string; id?: number }>;
}

const CACHE_TTL = 10 * 60 * 1000;

const cache = new Map<Platform, { items: HotSearchItem[]; at: number }>();

const loadNeteaseHot = async (): Promise<HotSearchItem[]> => {
  const res = await neteaseCall<NeteaseHotDetailResp>("search_hot_detail");
  return (res.data ?? [])
    .filter((row) => row.searchWord)
    .map((row) => ({
      keyword: row.searchWord,
      content: row.content,
      iconUrl: row.iconUrl,
      score: row.score,
    }));
};

const loadQQMusicHot = async (): Promise<HotSearchItem[]> => {
  const res = await qqmusicCall<QQMusicHotResp>("hot_search");
  return (res?.list ?? [])
    .map((row) => String(row.keyword ?? "").trim())
    .filter(Boolean)
    .map((keyword) => ({ keyword }));
};

export const getHotSearches = async (platform: Platform = "netease"): Promise<HotSearchItem[]> => {
  const now = Date.now();
  const cached = cache.get(platform);
  if (cached && now - cached.at < CACHE_TTL) return cached.items;

  let items: HotSearchItem[] = [];
  try {
    if (platform === "netease") items = await loadNeteaseHot();
    else if (platform === "qqmusic") items = await loadQQMusicHot();
  } catch (error) {
    console.warn(`[hot-search] ${platform} failed:`, error);
    return cached?.items ?? [];
  }

  cache.set(platform, { items, at: now });
  return items;
};
