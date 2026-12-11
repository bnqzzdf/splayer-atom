import type { AlbumSummary } from "@shared/types/library";
import type { Track } from "@shared/types/player";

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

export const pickSpotlightAlbum = (
  albums: readonly AlbumSummary[],
  excludeId?: string,
): AlbumSummary | null => {
  if (albums.length === 0) return null;
  const candidates =
    excludeId && albums.length > 1 ? albums.filter((album) => album.id !== excludeId) : albums;
  const covered = candidates.filter((album) => Boolean(album.cover));
  const pool = covered.length > 0 ? covered : candidates;
  return pool[Math.floor(Math.random() * pool.length)] ?? null;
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
