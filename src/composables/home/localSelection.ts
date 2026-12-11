import type { AlbumSummary } from "@shared/types/library";
import type { Track } from "@shared/types/player";

export const getLocalDateKey = (date = new Date()): string => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
};

export const hashString = (input: string): number => {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
};

const createSeededRandom = (seed: number): (() => number) => {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

export const seededShuffle = <T>(items: readonly T[], seed: number): T[] => {
  const list = [...items];
  const nextRand = createSeededRandom(seed);
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(nextRand() * (i + 1));
    [list[i], list[j]] = [list[j]!, list[i]!];
  }
  return list;
};

const shuffleCopy = <T>(items: readonly T[]): T[] => {
  const list = [...items];
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [list[i], list[j]] = [list[j]!, list[i]!];
  }
  return list;
};

export const collectRecentAlbumKeys = (tracks: readonly Track[]): Set<string> => {
  const keys = new Set<string>();
  for (const track of tracks) {
    if (track.album?.id) keys.add(track.album.id);
    const name = track.album?.name?.trim().toLocaleLowerCase();
    if (name) keys.add(`name:${name}`);
  }
  return keys;
};

const isRecentAlbum = (album: AlbumSummary, recentKeys: ReadonlySet<string>): boolean =>
  recentKeys.has(album.id) || recentKeys.has(`name:${album.name.trim().toLocaleLowerCase()}`);

export const sortRecentlyAddedAlbums = (
  albums: readonly AlbumSummary[],
  limit: number,
): AlbumSummary[] =>
  [...albums]
    .sort((a, b) => b.addedAt - a.addedAt || a.name.localeCompare(b.name))
    .slice(0, Math.max(0, limit));

export interface SpotlightPickOptions {
  dateKey?: string;
  step?: number;
}

export const pickSpotlightAlbum = (
  albums: readonly AlbumSummary[],
  options: SpotlightPickOptions = {},
): AlbumSummary | null => {
  if (albums.length === 0) return null;
  const covered = albums.filter((album) => Boolean(album.cover));
  const pool = [...(covered.length > 0 ? covered : albums)].sort((a, b) =>
    a.id.localeCompare(b.id),
  );
  const dateKey = options.dateKey ?? getLocalDateKey();
  const ordered = seededShuffle(pool, hashString(dateKey));
  const step = Math.abs(Math.trunc(options.step ?? 0));
  return ordered[step % ordered.length] ?? null;
};

export const pickRediscoverAlbums = (
  albums: readonly AlbumSummary[],
  excludeIds: ReadonlySet<string>,
  recentAlbumKeys: ReadonlySet<string>,
  limit: number,
): AlbumSummary[] => {
  if (limit <= 0) return [];
  const candidates = albums.filter((album) => !excludeIds.has(album.id));
  if (candidates.length === 0) return [];

  const unheardCovered: AlbumSummary[] = [];
  const unheardPlain: AlbumSummary[] = [];
  const recentCovered: AlbumSummary[] = [];
  const recentPlain: AlbumSummary[] = [];

  for (const album of candidates) {
    const recent = isRecentAlbum(album, recentAlbumKeys);
    const covered = Boolean(album.cover);
    if (!recent && covered) unheardCovered.push(album);
    else if (!recent) unheardPlain.push(album);
    else if (covered) recentCovered.push(album);
    else recentPlain.push(album);
  }

  return [
    ...shuffleCopy(unheardCovered),
    ...shuffleCopy(unheardPlain),
    ...shuffleCopy(recentCovered),
    ...shuffleCopy(recentPlain),
  ].slice(0, limit);
};
