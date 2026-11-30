
import type { TrackSource } from "@shared/types/player";

export type LinkType = "song" | "album" | "artist" | "playlist";

export interface ParsedLink {
  type: LinkType;
  id: string;
  source: TrackSource;
}

const RULES: Array<{ source: TrackSource; pattern: RegExp; typeMap: Record<string, LinkType> }> = [
  {
    source: "netease",
    pattern:
      /music\.163\.com(?:\/#)?\/(song|album|artist|playlist)(?:\?(?:.*&)?id=(\d+)|\/(\d+)(?:\/|\?))/,
    typeMap: { song: "song", album: "album", artist: "artist", playlist: "playlist" },
  },
];

export const parseMusicLink = (input: string): ParsedLink | null => {
  const trimmed = input.trim();
  for (const rule of RULES) {
    const match = trimmed.match(rule.pattern);
    if (!match) continue;
    const type = rule.typeMap[match[1]];
    if (!type) continue;
    const id = match[2] || match[3];
    if (!id) continue;
    return { type, id, source: rule.source };
  }
  return null;
};
