import type { RepeatMode, Track } from "@shared/types/player";
import type { ShuffleMode } from "@/stores/status";
import { shouldSkipDjTrack } from "@shared/utils/djMode";

export interface CandidateContext {
  playIndex: number;
  queue: readonly Track[];
  fmMode: boolean;
  fuckDjMode: boolean;
  shuffleMode: ShuffleMode;
  repeatMode: RepeatMode;
}

export interface CandidateResult {
  track: Track;
  index: number;
}

export const getNextTrackCandidate = (ctx: CandidateContext): CandidateResult | null => {
  if (ctx.fmMode) return null;
  const len = ctx.queue.length;
  if (len <= 1) return null;
  if (ctx.repeatMode === "off" && ctx.playIndex >= len - 1) return null;
  if (ctx.shuffleMode === "on" && ctx.playIndex >= len - 1) return null;

  let candidateIndex = (ctx.playIndex + 1) % len;
  let count = 0;

  while (count < len) {
    if (ctx.shuffleMode === "on" && candidateIndex >= len) return null;
    const track = ctx.queue[candidateIndex];
    if (track) {
      if (!ctx.fuckDjMode || !shouldSkipDjTrack(track)) {
        return { track, index: candidateIndex };
      }
    }
    candidateIndex = ctx.shuffleMode === "on" ? candidateIndex + 1 : (candidateIndex + 1) % len;
    count++;
  }

  return null;
};
