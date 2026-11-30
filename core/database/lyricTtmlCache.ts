
import { getDb } from "./index";

const NEGATIVE_TTL_MS = 72 * 60 * 60 * 1000;

export type Platform = "netease" | "qqmusic";

export const getCachedTTML = (platform: Platform, id: string): string | null | "miss" => {
  const row = getDb()
    .prepare("SELECT content, fetched_at FROM lyric_ttml_cache WHERE platform = ? AND id = ?")
    .get(platform, id) as { content: string | null; fetched_at: number } | undefined;
  if (!row) return "miss";
  if (row.content !== null) return row.content;
  if (Date.now() - row.fetched_at > NEGATIVE_TTL_MS) return "miss";
  return null;
};

export const setCachedTTML = (platform: Platform, id: string, content: string | null): void => {
  getDb()
    .prepare(
      `INSERT INTO lyric_ttml_cache (platform, id, content, fetched_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(platform, id) DO UPDATE SET
         content = excluded.content,
         fetched_at = excluded.fetched_at`,
    )
    .run(platform, id, content, Date.now());
};

export const clearLyricTtmlCache = (): void => {
  getDb().prepare("DELETE FROM lyric_ttml_cache").run();
};
