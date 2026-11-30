import fs from "node:fs";
import path from "node:path";
import { getArtistCacheDir } from "@main/utils/config";
import { toCacheUrl } from "@main/atom/cacheUrl";
import { runtimeFetch } from "@main/atom/runtime/fetch";
import { runtimeEnvironment } from "@main/atom/runtime/environment";

const UA = `SPlayer-Atom/${runtimeEnvironment.appVersion} (https://github.com/bnqzzdf/splayer-atom)`;

const PREFETCH_CONCURRENCY = 2;

const avatarInFlight = new Map<string, Promise<string | null>>();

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
  const response = await runtimeFetch(url, {
    headers: { "User-Agent": UA },
  });
  if (!response.ok) return null;
  const data = (await response.json()) as { artists?: { id: string; score: number }[] };
  const artist = data.artists?.[0];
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
    if (Date.now() - stat.mtimeMs < 7 * 24 * 60 * 60 * 1000) return null;
    fs.unlinkSync(notFoundPath);
  }
  try {
    const mbid = await searchMusicBrainzId(name);
    if (!mbid) {
      fs.writeFileSync(notFoundPath, "");
      return null;
    }
    const thumbUrl = await fetchAudioDbThumb(mbid);
    if (!thumbUrl) {
      fs.writeFileSync(notFoundPath, "");
      return null;
    }
    const ok = await downloadImage(thumbUrl, cachePath);
    if (!ok) {
      fs.writeFileSync(notFoundPath, "");
      return null;
    }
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
