import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { getAppCacheDir, getArtistCacheDir } from "@main/utils/config";
import { toCacheUrl } from "@main/atom/cacheUrl";
import { runtimeFetch } from "@main/atom/runtime/fetch";
import { runtimeEnvironment } from "@main/atom/runtime/environment";

const UA = `SPlayer-Atom/${runtimeEnvironment.appVersion} (https://github.com/bnqzzdf/splayer-atom)`;

const PREFETCH_CONCURRENCY = 2;
const DEFAULT_MB_RATE_LIMIT_MS = 1050;
const MB_REQUEST_TIMEOUT_MS = 15_000;
const ARTIST_CACHE_MAX_FILES = 2000;
const ARTIST_CACHE_MAX_BYTES = 64 * 1024 * 1024;
const MB_JSON_CACHE_MAX_FILES = 256;
const MB_JSON_CACHE_MAX_BYTES = 16 * 1024 * 1024;
const MB_JSON_CACHE_TTL_MS = 14 * 24 * 60 * 60 * 1000;
const NOT_FOUND_TTL_MS = 7 * 24 * 60 * 60 * 1000;

const avatarInFlight = new Map<string, Promise<string | null>>();

let mbRateLimitMs = DEFAULT_MB_RATE_LIMIT_MS;
let lastMbRequestAt = 0;
let mbQueue: Promise<void> = Promise.resolve();

export type MusicBrainzFetch = (
  url: string,
  init?: { headers?: Record<string, string>; signal?: AbortSignal },
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown>; arrayBuffer(): Promise<ArrayBuffer> }>;

export const setMusicBrainzRateLimitMsForTest = (ms: number): void => {
  mbRateLimitMs = Math.max(0, ms);
  lastMbRequestAt = 0;
};

export const scheduleMusicBrainzRequest = <T>(task: () => Promise<T>): Promise<T> => {
  const run = async (): Promise<T> => {
    if (mbRateLimitMs > 0) {
      const waitMs = mbRateLimitMs - (Date.now() - lastMbRequestAt);
      if (waitMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, waitMs));
      }
    }
    // 记录发车时间，保证所有 MusicBrainz ws/2 请求严格遵守 >= 1 req/s 限流
    lastMbRequestAt = Date.now();
    return task();
  };
  const next = mbQueue.then(run, run);
  mbQueue = next.then(
    () => undefined,
    () => undefined,
  );
  return next;
};

export interface CacheEvictionPolicy {
  maxFiles: number;
  maxBytes: number;
  ttlMs?: number;
}

export const evictDiskCacheDir = (dir: string, policy: CacheEvictionPolicy): number => {
  if (!fs.existsSync(dir)) return 0;
  let names: string[];
  try {
    names = fs.readdirSync(dir);
  } catch {
    return 0;
  }

  const now = Date.now();
  const entries: Array<{ fullPath: string; size: number; mtimeMs: number }> = [];
  let removed = 0;

  for (const name of names) {
    const fullPath = path.join(dir, name);
    try {
      const stat = fs.statSync(fullPath);
      if (!stat.isFile()) continue;
      if (policy.ttlMs != null && now - stat.mtimeMs > policy.ttlMs) {
        fs.unlinkSync(fullPath);
        removed++;
        continue;
      }
      entries.push({ fullPath, size: stat.size, mtimeMs: stat.mtimeMs });
    } catch {
      continue;
    }
  }

  let totalBytes = entries.reduce((sum, entry) => sum + entry.size, 0);
  if (entries.length <= policy.maxFiles && totalBytes <= policy.maxBytes) return removed;

  entries.sort((a, b) => a.mtimeMs - b.mtimeMs);
  let remainingCount = entries.length;
  for (const entry of entries) {
    if (remainingCount <= policy.maxFiles && totalBytes <= policy.maxBytes) break;
    try {
      fs.unlinkSync(entry.fullPath);
      removed++;
      remainingCount--;
      totalBytes -= entry.size;
    } catch {
      continue;
    }
  }
  return removed;
};

const getMbJsonCacheDir = (): string => path.join(getAppCacheDir(), "musicbrainz");

const readMbJsonCache = <T>(cacheKey: string): T | null => {
  const dir = getMbJsonCacheDir();
  const hash = createHash("sha256").update(cacheKey).digest("hex").slice(0, 24);
  const filePath = path.join(dir, `${hash}.json`);
  if (!fs.existsSync(filePath)) return null;
  try {
    const stat = fs.statSync(filePath);
    if (Date.now() - stat.mtimeMs > MB_JSON_CACHE_TTL_MS) {
      fs.unlinkSync(filePath);
      return null;
    }
    const parsed = JSON.parse(fs.readFileSync(filePath, "utf8")) as T;
    const nowSec = Date.now() / 1000;
    try {
      fs.utimesSync(filePath, nowSec, nowSec);
    } catch {}
    return parsed;
  } catch {
    return null;
  }
};

const writeMbJsonCache = (cacheKey: string, payload: unknown): void => {
  const dir = getMbJsonCacheDir();
  try {
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    const hash = createHash("sha256").update(cacheKey).digest("hex").slice(0, 24);
    const filePath = path.join(dir, `${hash}.json`);
    fs.writeFileSync(filePath, JSON.stringify(payload), "utf8");
    evictDiskCacheDir(dir, {
      maxFiles: MB_JSON_CACHE_MAX_FILES,
      maxBytes: MB_JSON_CACHE_MAX_BYTES,
      ttlMs: MB_JSON_CACHE_TTL_MS,
    });
  } catch {}
};

const fetchMbJson = async <T>(
  url: string,
  cacheKey: string,
  fetchImpl: MusicBrainzFetch = runtimeFetch,
): Promise<T | null> => {
  const cached = readMbJsonCache<T>(cacheKey);
  if (cached !== null) return cached;

  const data = await scheduleMusicBrainzRequest(async () => {
    const response = await fetchImpl(url, {
      headers: { "User-Agent": UA, Accept: "application/json" },
      signal: AbortSignal.timeout(MB_REQUEST_TIMEOUT_MS),
    });
    if (!response.ok) return null;
    return (await response.json()) as T;
  });

  if (data !== null) writeMbJsonCache(cacheKey, data);
  return data;
};

export interface MbReleaseSearchHit {
  id: string;
  title: string;
  score: number;
  date?: string;
  country?: string;
  "artist-credit"?: Array<{ name?: string; joinphrase?: string; artist?: { id?: string; name?: string } }>;
  "label-info"?: Array<{ "catalog-number"?: string; label?: { name?: string } }>;
  media?: Array<{ "track-count"?: number; title?: string; position?: number }>;
}

export interface MbRelation {
  type?: string;
  attributes?: string[];
  artist?: { id?: string; name?: string };
  work?: {
    id?: string;
    title?: string;
    relations?: MbRelation[];
  };
}

export interface MbReleaseTrack {
  id?: string;
  number?: string;
  position?: number;
  title?: string;
  length?: number;
  recording?: {
    id?: string;
    title?: string;
    length?: number;
    "first-release-date"?: string;
    "artist-credit"?: Array<{ name?: string; joinphrase?: string; artist?: { name?: string } }>;
    relations?: MbRelation[];
  };
}

export interface MbReleaseDetail {
  id: string;
  title: string;
  date?: string;
  country?: string;
  "artist-credit"?: Array<{ name?: string; joinphrase?: string; artist?: { name?: string } }>;
  "label-info"?: Array<{ "catalog-number"?: string; label?: { name?: string } }>;
  media?: Array<{
    position?: number;
    title?: string;
    "track-count"?: number;
    tracks?: MbReleaseTrack[];
  }>;
}

const escapeLucene = (value: string): string =>
  value.replace(/[+\-!(){}[\]^"~*?:\\/]/g, " ").replace(/\s+/g, " ").trim();

export const searchMusicBrainzReleases = async (
  params: { title: string; artist?: string; trackCount?: number; limit?: number },
  fetchImpl: MusicBrainzFetch = runtimeFetch,
): Promise<MbReleaseSearchHit[]> => {
  const cleanTitle = escapeLucene(params.title);
  if (!cleanTitle) return [];
  const clauses = [`release:"${cleanTitle}"`];
  const cleanArtist = params.artist ? escapeLucene(params.artist) : "";
  if (cleanArtist) clauses.push(`artist:"${cleanArtist}"`);
  if (params.trackCount && params.trackCount > 0) {
    clauses.push(`tracks:${Math.trunc(params.trackCount)}`);
  }
  const limit = Math.max(1, Math.min(params.limit ?? 5, 10));
  const query = clauses.join(" AND ");
  const url = `https://musicbrainz.org/ws/2/release/?query=${encodeURIComponent(query)}&fmt=json&limit=${limit}`;
  const data = await fetchMbJson<{ releases?: MbReleaseSearchHit[] }>(
    url,
    `release-search:${query}:${limit}`,
    fetchImpl,
  );
  if (data?.releases && data.releases.length > 0) return data.releases;

  // 若严格 trackCount/artist 组合未命中，放宽为仅按专辑标题检索
  if (clauses.length > 1) {
    const fallbackQuery = `release:"${cleanTitle}"`;
    const fallbackUrl = `https://musicbrainz.org/ws/2/release/?query=${encodeURIComponent(fallbackQuery)}&fmt=json&limit=${limit}`;
    const fallback = await fetchMbJson<{ releases?: MbReleaseSearchHit[] }>(
      fallbackUrl,
      `release-search:${fallbackQuery}:${limit}`,
      fetchImpl,
    );
    return fallback?.releases ?? [];
  }
  return [];
};

export const fetchMusicBrainzReleaseDetail = async (
  mbReleaseId: string,
  fetchImpl: MusicBrainzFetch = runtimeFetch,
): Promise<MbReleaseDetail | null> => {
  const cleanId = mbReleaseId.trim();
  if (!cleanId) return null;
  const inc = "recordings+artist-credits+labels+work-rels+artist-rels+recording-level-rels+work-level-rels";
  const url = `https://musicbrainz.org/ws/2/release/${encodeURIComponent(cleanId)}?inc=${inc}&fmt=json`;
  return fetchMbJson<MbReleaseDetail>(url, `release-detail:${cleanId}`, fetchImpl);
};

const normalizeArtistName = (artistName: string): string => artistName.trim().toLowerCase();

const getCacheFileName = (artistName: string): string => {
  const safe = Buffer.from(artistName.toLowerCase()).toString("base64url");
  return `${safe}.jpg`;
};

const getNotFoundFileName = (artistName: string): string => {
  const safe = Buffer.from(artistName.toLowerCase()).toString("base64url");
  return `${safe}.notfound`;
};

const ensureCacheDir = (): void => {
  if (!fs.existsSync(getArtistCacheDir())) {
    fs.mkdirSync(getArtistCacheDir(), { recursive: true });
  }
};

const searchMusicBrainzId = async (artistName: string): Promise<string | null> => {
  const url = `https://musicbrainz.org/ws/2/artist/?query=artist:${encodeURIComponent(artistName)}&fmt=json&limit=1`;
  const data = await fetchMbJson<{ artists?: { id: string; score: number }[] }>(
    url,
    `artist-search:${artistName.toLowerCase()}`,
  );
  const artist = data?.artists?.[0];
  if (!artist || artist.score < 90) return null;
  return artist.id;
};

const fetchAudioDbThumb = async (mbid: string): Promise<string | null> => {
  const url = `https://www.theaudiodb.com/api/v1/json/2/artist-mb.php?i=${mbid}`;
  const response = await runtimeFetch(url, {
    headers: { "User-Agent": UA },
  });
  if (!response.ok) return null;
  const data = (await response.json()) as {
    artists?: { strArtistThumb?: string; strArtistFanart?: string }[];
  };
  const artist = data.artists?.[0];
  return artist?.strArtistThumb || artist?.strArtistFanart || null;
};

const downloadImage = async (imageUrl: string, savePath: string): Promise<boolean> => {
  const response = await runtimeFetch(imageUrl, {
    headers: { "User-Agent": UA },
  });
  if (!response.ok) return false;
  const buffer = Buffer.from(await response.arrayBuffer());
  fs.writeFileSync(savePath, buffer);
  return true;
};

const evictArtistCache = (): void => {
  evictDiskCacheDir(getArtistCacheDir(), {
    maxFiles: ARTIST_CACHE_MAX_FILES,
    maxBytes: ARTIST_CACHE_MAX_BYTES,
  });
};

const fetchArtistAvatarCore = async (artistName: string): Promise<string | null> => {
  const name = artistName.trim();
  ensureCacheDir();
  const cacheFileName = getCacheFileName(name);
  const cachePath = path.join(getArtistCacheDir(), cacheFileName);
  if (fs.existsSync(cachePath)) {
    return toCacheUrl(cachePath) ?? null;
  }
  const notFoundPath = path.join(getArtistCacheDir(), getNotFoundFileName(name));
  if (fs.existsSync(notFoundPath)) {
    const stat = fs.statSync(notFoundPath);
    if (Date.now() - stat.mtimeMs < NOT_FOUND_TTL_MS) return null;
    fs.unlinkSync(notFoundPath);
  }
  try {
    const mbid = await searchMusicBrainzId(name);
    if (!mbid) {
      fs.writeFileSync(notFoundPath, "");
      evictArtistCache();
      return null;
    }
    const thumbUrl = await fetchAudioDbThumb(mbid);
    if (!thumbUrl) {
      fs.writeFileSync(notFoundPath, "");
      evictArtistCache();
      return null;
    }
    const ok = await downloadImage(thumbUrl, cachePath);
    if (!ok) {
      fs.writeFileSync(notFoundPath, "");
      evictArtistCache();
      return null;
    }
    evictArtistCache();
    return toCacheUrl(cachePath) ?? null;
  } catch {
    return null;
  }
};

export const fetchArtistAvatar = async (artistName: string): Promise<string | null> => {
  if (!artistName?.trim()) return null;
  const key = normalizeArtistName(artistName);
  const existing = avatarInFlight.get(key);
  if (existing) return existing;
  const task = fetchArtistAvatarCore(artistName);
  avatarInFlight.set(key, task);
  try {
    return await task;
  } finally {
    avatarInFlight.delete(key);
  }
};

export const prefetchArtistAvatars = async (
  artistNames: string[],
): Promise<Record<string, string>> => {
  const deduped = new Map<string, string>();
  for (const name of artistNames) {
    if (!name?.trim()) continue;
    const key = normalizeArtistName(name);
    if (!key || deduped.has(key)) continue;
    deduped.set(key, name.trim());
  }
  const queue = [...deduped.values()];
  const result: Record<string, string> = {};
  if (!queue.length) return result;
  let index = 0;
  const worker = async (): Promise<void> => {
    while (index < queue.length) {
      const current = queue[index++];
      const avatar = await fetchArtistAvatar(current);
      if (avatar) result[normalizeArtistName(current)] = avatar;
    }
  };
  const workerCount = Math.min(PREFETCH_CONCURRENCY, queue.length);
  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  return result;
};
