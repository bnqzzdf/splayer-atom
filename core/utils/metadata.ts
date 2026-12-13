import type { Artist, Album } from "@shared/types/player";

// 不按逗号或 & 拆分，避免破坏 "Beethoven, Ludwig van" 与 "Orchestra & Chorus"
const ARTIST_SEPARATOR = /\s*\b(?:feat|ft)\.?\s+|\s*[/;×|、]\s*/i;

export const parseArtistNames = (raw: string | string[] | undefined | null): string[] => {
  if (!raw) return [];
  if (Array.isArray(raw)) {
    return raw.map((name) => name.trim()).filter(Boolean);
  }
  return raw
    .split(ARTIST_SEPARATOR)
    .map((name) => name.trim())
    .filter(Boolean);
};

export const parseArtists = (raw: string | string[]): Artist[] =>
  parseArtistNames(raw).map((name) => ({ name }));

export const parseAlbum = (raw: string): Album | undefined => {
  const name = raw.trim();
  return name ? { name } : undefined;
};
