
import type { Track } from "@shared/types/player";

export interface LyricCandidate<Extra = unknown> {
  name: string;
  artist: string;
  album?: string;
  duration?: number;
  extra: Extra;
}

export const normalize = (text: string | undefined | null): string => {
  if (!text) return "";
  return text.toLowerCase().replace(/[、&;，,/|()·・\s\-_'"`~!?？！.。]+/g, "");
};

const bothContains = (left: string, right: string): boolean =>
  left.length > 0 && right.length > 0 && (left.includes(right) || right.includes(left));

const splitArtists = (text: string | undefined | null): string[] =>
  (text ?? "")
    .split(/[、&;，,/|·・]+/g)
    .map(normalize)
    .filter(Boolean);

export const normalizeTrackArtists = (track: Track): string[] =>
  track.artists.map((artist) => normalize(artist.name)).filter(Boolean);

export const buildLyricSearchKeyword = (track: Track): string =>
  [track.title, track.artists.map((artist) => artist.name).join(" ")]
    .map((part) => part.trim())
    .filter(Boolean)
    .join(" ");

const artistMatches = (
  candidateArtist: string | undefined | null,
  trackArtists: readonly string[],
): { exact: boolean; contains: boolean } => {
  if (trackArtists.length === 0) return { exact: false, contains: false };
  const candFull = normalize(candidateArtist);
  const candParts = splitArtists(candidateArtist);
  if (!candFull) return { exact: false, contains: false };
  const exact = trackArtists.some(
    (artist) => candFull === artist || candParts.some((part) => part === artist),
  );
  if (exact) return { exact: true, contains: false };
  const contains = trackArtists.some(
    (artist) =>
      artist.length >= 2 &&
      (bothContains(candFull, artist) || candParts.some((part) => bothContains(part, artist))),
  );
  return { exact: false, contains };
};

const durationClose = (leftMs?: number, rightMs?: number, tolMs = 5000): boolean => {
  if (!leftMs || !rightMs) return false;
  return Math.abs(leftMs - rightMs) <= tolMs;
};

const durationFar = (leftMs?: number, rightMs?: number, tolMs = 20000): boolean => {
  if (!leftMs || !rightMs) return false;
  return Math.abs(leftMs - rightMs) > tolMs;
};

const NAME_CONTAIN_MIN_RATIO = 0.34;

export const pickBestCandidate = <E>(
  candidates: LyricCandidate<E>[],
  track: Track,
): LyricCandidate<E> | null => {
  const trackName = normalize(track.title);
  const trackArtists = normalizeTrackArtists(track);
  const trackAlbum = normalize(track.album?.name);
  const trackDuration = track.duration;

  let best: LyricCandidate<E> | null = null;
  let bestScore = 0;

  for (const candidate of candidates) {
    const candName = normalize(candidate.name);
    const candAlbum = normalize(candidate.album);

    const nameExact = candName.length > 0 && candName === trackName;
    if (!nameExact) {
      if (!bothContains(candName, trackName)) continue;
      const longer = Math.max(candName.length, trackName.length);
      const shorter = Math.min(candName.length, trackName.length);
      if (shorter / longer < NAME_CONTAIN_MIN_RATIO) continue;
    }

    if (durationFar(candidate.duration, trackDuration)) continue;

    const artist = artistMatches(candidate.artist, trackArtists);
    if (trackArtists.length > 0 && !artist.exact && !artist.contains) continue;
    if (
      !nameExact &&
      !artist.exact &&
      !artist.contains &&
      !durationClose(candidate.duration, trackDuration)
    ) {
      continue;
    }

    let score = nameExact ? 10 : 4;
    if (artist.exact) score += 5;
    else if (artist.contains) score += 2;
    if (trackAlbum && candAlbum === trackAlbum) score += 2;
    if (durationClose(candidate.duration, trackDuration)) score += 3;

    if (score > bestScore) {
      bestScore = score;
      best = candidate;
    }
  }

  return best;
};
