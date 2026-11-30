import type { TrackSource } from "@shared/types/player";
import { getDb } from "./index";

export interface SongCacheRow {
  cacheKey: string;
  source: TrackSource;
  filename: string;
  size: number;
  mime: string | null;
  cachedAt: number;
  lastUsedAt: number;
}

interface RawRow {
  cache_key: string;
  source: TrackSource;
  filename: string;
  size: number;
  mime: string | null;
  cached_at: number;
  last_used_at: number;
}

const toRow = (raw: RawRow): SongCacheRow => ({
  cacheKey: raw.cache_key,
  source: raw.source,
  filename: raw.filename,
  size: raw.size,
  mime: raw.mime,
  cachedAt: raw.cached_at,
  lastUsedAt: raw.last_used_at,
});

export const findByKey = (cacheKey: string): SongCacheRow | null => {
  const raw = getDb().prepare("SELECT * FROM song_cache WHERE cache_key = ?").get(cacheKey) as
    RawRow | undefined;
  return raw ? toRow(raw) : null;
};

export const findByFilename = (filename: string): SongCacheRow | null => {
  const raw = getDb().prepare("SELECT * FROM song_cache WHERE filename = ?").get(filename) as
    RawRow | undefined;
  return raw ? toRow(raw) : null;
};

export const touchLastUsed = (cacheKey: string, now: number): void => {
  getDb().prepare("UPDATE song_cache SET last_used_at = ? WHERE cache_key = ?").run(now, cacheKey);
};

export const upsert = (row: SongCacheRow): void => {
  getDb()
    .prepare(
      `INSERT INTO song_cache (cache_key, source, filename, size, mime, cached_at, last_used_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(cache_key) DO UPDATE SET
         source = excluded.source,
         filename = excluded.filename,
         size = excluded.size,
         mime = excluded.mime,
         cached_at = excluded.cached_at,
         last_used_at = excluded.last_used_at`,
    )
    .run(row.cacheKey, row.source, row.filename, row.size, row.mime, row.cachedAt, row.lastUsedAt);
};

export const deleteByKey = (cacheKey: string): void => {
  getDb().prepare("DELETE FROM song_cache WHERE cache_key = ?").run(cacheKey);
};

export const totalSize = (): number => {
  const row = getDb().prepare("SELECT SUM(size) AS total FROM song_cache").get() as
    { total: number | null } | undefined;
  return row?.total ?? 0;
};

export const listAllFilenames = (): string[] => {
  const rows = getDb().prepare("SELECT filename FROM song_cache").all() as { filename: string }[];
  return rows.map((entry) => entry.filename);
};

export const listLruVictims = (limit: number): SongCacheRow[] => {
  const rows = getDb()
    .prepare("SELECT * FROM song_cache ORDER BY last_used_at ASC LIMIT ?")
    .all(limit) as RawRow[];
  return rows.map(toRow);
};

export const clearAll = (): void => {
  getDb().prepare("DELETE FROM song_cache").run();
};
