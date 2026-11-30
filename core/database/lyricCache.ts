
import type { LyricMatchResult } from "@shared/types/lyrics";
import type { Platform } from "@shared/types/platform";
import { getDb } from "./index";

export const getCachedLyric = (platform: Platform, platformId: string): LyricMatchResult | null => {
  const row = getDb()
    .prepare("SELECT data FROM lyric_cache WHERE platform = ? AND platform_id = ?")
    .get(platform, platformId) as { data: string } | undefined;
  if (!row) return null;
  try {
    return JSON.parse(row.data) as LyricMatchResult;
  } catch {
    return null;
  }
};

export const setCachedLyric = (
  platform: Platform,
  platformId: string,
  result: LyricMatchResult,
): void => {
  getDb()
    .prepare(
      `INSERT INTO lyric_cache (platform, platform_id, data, fetched_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(platform, platform_id) DO UPDATE SET
         data = excluded.data,
         fetched_at = excluded.fetched_at`,
    )
    .run(platform, platformId, JSON.stringify(result), Date.now());
};

export const clearLyricCache = (): void => {
  getDb().prepare("DELETE FROM lyric_cache").run();
};
