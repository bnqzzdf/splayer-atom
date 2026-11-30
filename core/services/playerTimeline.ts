import type { Track } from "@shared/types/player";

export interface CueRange {
  startMs: number;
  durationMs: number;
  directRelative: boolean;
}

let activeCueRange: CueRange | null = null;

export interface DirectCueSegment {
  startFrame75: number;
  endFrame75?: number;
}

export const directCueSegmentFromTrack = (
  track: Track | null | undefined,
): DirectCueSegment | null => {
  if (track?.cueStartMs == null || track.cueEndMs == null) return null;
  const startFrame75 = track.cueStartFrame75;
  if (startFrame75 == null) return null;
  const endFrame75 = track.cueEndFrame75;
  if (!Number.isSafeInteger(startFrame75) || startFrame75 < 0) return null;
  if (endFrame75 != null && (!Number.isSafeInteger(endFrame75) || endFrame75 <= startFrame75)) {
    return null;
  }
  return { startFrame75, endFrame75 };
};

export const cueRangeFromTrack = (track: Track | null | undefined): CueRange | null => {
  const start = track?.cueStartMs;
  const end = track?.cueEndMs;
  if (start == null || end == null || end <= start) return null;
  return { startMs: start, durationMs: end - start, directRelative: false };
};

export const setActiveCueTrack = (
  track: Track | null | undefined,
  directRelative = false,
): CueRange | null => {
  const range = cueRangeFromTrack(track);
  activeCueRange = range ? { ...range, directRelative } : null;
  return activeCueRange;
};

export const clearActiveCueRange = (): void => {
  activeCueRange = null;
};

export const toDisplayPositionMs = (positionMs: number): number => {
  if (!activeCueRange) return positionMs;
  if (activeCueRange.directRelative) {
    return Math.max(0, Math.min(activeCueRange.durationMs, positionMs));
  }
  return Math.max(0, Math.min(activeCueRange.durationMs, positionMs - activeCueRange.startMs));
};

export const toDisplayDurationMs = (durationMs: number): number =>
  activeCueRange?.durationMs ?? durationMs;

export const toEnginePositionMs = (positionMs: number): number =>
  activeCueRange && !activeCueRange.directRelative
    ? activeCueRange.startMs + positionMs
    : positionMs;

export const isActiveDirectCueSegment = (): boolean => activeCueRange?.directRelative === true;
