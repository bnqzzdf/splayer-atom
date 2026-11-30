import type { Artist, Album } from "@shared/types/player";

const ARTIST_SEPARATOR = /\s*\b(?:feat|ft)\.?\s+|[/&;,×|、，]\s*/i;

export const parseArtists = (raw: string): Artist[] => {
  if (!raw) return [];
  return raw
    .split(ARTIST_SEPARATOR)
    .map((name) => name.trim())
    .filter(Boolean)
    .map((name) => ({ name }));
};

export const parseAlbum = (raw: string): Album | undefined => {
  const name = raw.trim();
  return name ? { name } : undefined;
};
