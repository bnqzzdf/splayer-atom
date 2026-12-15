import { getDb, isDbOpen } from "./index";

const MAX_PROJECTION_CACHE_ENTRIES = 32;
const LIBRARY_VERSION_META_KEY = "library_version";

const cache = new Map<string, unknown>();
let generation = 0;
let classicalIndexesVerifiedGeneration = -1;
let cachedLibraryVersion: string | null = null;

export interface CacheProjectionOptions {
  persistent?: boolean;
}

export const getLibraryDataVersion = (): string => {
  if (cachedLibraryVersion !== null) return cachedLibraryVersion;
  if (!isDbOpen()) return "0";
  try {
    const database = getDb();
    const row = database
      .prepare("SELECT value FROM library_meta WHERE key = ? LIMIT 1")
      .get(LIBRARY_VERSION_META_KEY) as { value: string } | undefined;
    if (row?.value) {
      cachedLibraryVersion = row.value;
      return row.value;
    }
    try {
      database
        .prepare("INSERT OR IGNORE INTO library_meta (key, value) VALUES (?, '1')")
        .run(LIBRARY_VERSION_META_KEY);
    } catch {
    }
    cachedLibraryVersion = "1";
    return cachedLibraryVersion;
  } catch {
    return "1";
  }
};

export const getCachedProjection = <T>(
  key: string,
  options?: CacheProjectionOptions,
): T | undefined => {
  if (cache.has(key)) {
    const value = cache.get(key) as T;
    cache.delete(key);
    cache.set(key, value);
    return value;
  }
  if (!options?.persistent || !isDbOpen()) return undefined;
  try {
    const version = getLibraryDataVersion();
    const row = getDb()
      .prepare(
        "SELECT payload_json FROM library_projection_cache WHERE cache_key = ? AND library_version = ? LIMIT 1",
      )
      .get(key, version) as { payload_json: string } | undefined;
    if (!row) return undefined;
    const parsed = JSON.parse(row.payload_json) as T;
    if (cache.size >= MAX_PROJECTION_CACHE_ENTRIES) {
      const oldestKey = cache.keys().next().value;
      if (oldestKey !== undefined) cache.delete(oldestKey);
    }
    cache.set(key, parsed);
    return parsed;
  } catch {
    return undefined;
  }
};

export const setCachedProjection = <T>(
  key: string,
  value: T,
  options?: CacheProjectionOptions,
): T => {
  if (cache.has(key)) {
    cache.delete(key);
  } else if (cache.size >= MAX_PROJECTION_CACHE_ENTRIES) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey !== undefined) cache.delete(oldestKey);
  }
  cache.set(key, value);

  if (options?.persistent && isDbOpen()) {
    try {
      const version = getLibraryDataVersion();
      getDb()
        .prepare(
          `INSERT OR REPLACE INTO library_projection_cache
             (cache_key, library_version, payload_json, updated_at)
           VALUES (?, ?, ?, ?)`,
        )
        .run(key, version, JSON.stringify(value), Date.now());
    } catch {
    }
  }
  return value;
};

export const resetMemoryProjectionCache = (): void => {
  cache.clear();
  generation++;
  classicalIndexesVerifiedGeneration = -1;
  cachedLibraryVersion = null;
};

export const invalidateLibraryProjectionCache = (options?: { memoryOnlyKey?: string }): void => {
  if (options?.memoryOnlyKey) {
    cache.delete(options.memoryOnlyKey);
    return;
  }
  cache.clear();
  generation++;
  classicalIndexesVerifiedGeneration = -1;

  if (!isDbOpen()) {
    cachedLibraryVersion = null;
    return;
  }
  try {
    const database = getDb();
    const current = cachedLibraryVersion ?? getLibraryDataVersion();
    const parsed = Number.parseInt(current, 10);
    const nextVersion = String(Number.isFinite(parsed) && parsed > 0 ? parsed + 1 : 2);
    database.transaction(() => {
      database
        .prepare("INSERT OR REPLACE INTO library_meta (key, value) VALUES (?, ?)")
        .run(LIBRARY_VERSION_META_KEY, nextVersion);
      database.prepare("DELETE FROM library_projection_cache").run();
    })();
    cachedLibraryVersion = nextVersion;
  } catch {
    cachedLibraryVersion = null;
  }
};

export const isClassicalIndexesVerified = (): boolean =>
  classicalIndexesVerifiedGeneration === generation;

export const markClassicalIndexesVerified = (): void => {
  classicalIndexesVerifiedGeneration = generation;
};
