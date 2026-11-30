
import type { Track } from "@shared/types/player";

export interface TagMatchContext {
  title: string;
  artist: string;
  album?: string;
  durationMs?: number;
}

export interface RankedTagCandidate {
  track: Track;
  score: number;
  durationFar: boolean;
}

const normalize = (text: string | undefined | null): string => {
  if (!text) return "";
  return text.toLowerCase().replace(/[、&;，,/|()·・\s\-_'"`~!?？！.。]+/g, "");
};

const bothContains = (left: string, right: string): boolean =>
  left.length > 0 && right.length > 0 && (left.includes(right) || right.includes(left));

const durationDiff = (leftMs?: number, rightMs?: number): number | null => {
  if (!leftMs || !rightMs) return null;
  return Math.abs(leftMs - rightMs);
};

export const rankTagCandidates = (
  candidates: readonly Track[],
  context: TagMatchContext,
): RankedTagCandidate[] => {
  const ctxTitle = normalize(context.title);
  const ctxArtist = normalize(context.artist);
  const ctxAlbum = normalize(context.album);

  const ranked = candidates.map((track) => {
    const candTitle = normalize(track.title);
    const candArtist = normalize(track.artists.map((artist) => artist.name).join(""));
    const candAlbum = normalize(track.album?.name);
    const diff = durationDiff(track.duration, context.durationMs);

    const titleExact = candTitle.length > 0 && candTitle === ctxTitle;
    const artistExact = ctxArtist.length > 0 && candArtist === ctxArtist;

    let score = 0;
    if (titleExact) score += 10;
    else if (bothContains(candTitle, ctxTitle)) score += 4;
    if (artistExact) score += 5;
    else if (bothContains(candArtist, ctxArtist)) score += 2;
    if (ctxAlbum && candAlbum === ctxAlbum) score += 2;
    if (diff !== null && diff <= 5000) score += 3;

    return { track, score, durationFar: diff !== null && diff > 20000 };
  });

  return ranked.sort((left, right) => {
    if (left.durationFar !== right.durationFar) return left.durationFar ? 1 : -1;
    return right.score - left.score;
  });
};
