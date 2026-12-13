import { insertPlayEvent } from "@main/database/playStats";
import { defaultScrobbleThresholdMs } from "@main/services/playProgress";
import type { PlayerState, Track } from "@shared/types/player";

const MIN_RECORD_MS = 5000;

export const isCompletedPlay = (durationMs: number, listenedMs: number): boolean => {
  if (listenedMs < MIN_RECORD_MS) return false;
  if (!Number.isFinite(durationMs) || durationMs <= 0) return true;
  const durationSec = durationMs / 1000;
  if (durationSec <= 30) return listenedMs >= durationMs * 0.5;
  return listenedMs >= defaultScrobbleThresholdMs(durationSec);
};

interface CoreStatsSession {
  track: Track;
  startedAt: number;
  listenedMs: number;
  playingSince: number | null;
}

let session: CoreStatsSession | null = null;

const settle = (): void => {
  if (!session || session.playingSince === null) return;
  session.listenedMs += Date.now() - session.playingSince;
  session.playingSince = null;
};

const finalize = (): void => {
  if (!session) return;
  settle();
  const { track, startedAt, listenedMs } = session;
  session = null;
  if (listenedMs < MIN_RECORD_MS) return;
  const completed = isCompletedPlay(track.duration, listenedMs);
  insertPlayEvent({ track, startedAt, listenedMs, completed });
};

export const beginCorePlayStats = (track: Track, autoPlay: boolean): void => {
  const now = Date.now();
  if (session && session.track.source === track.source && session.track.id === track.id) {
    settle();
    session.track = track;
    session.playingSince = autoPlay ? now : null;
    return;
  }
  finalize();
  session = {
    track,
    startedAt: now,
    listenedMs: 0,
    playingSince: autoPlay ? now : null,
  };
};

export const onCorePlayerState = (state: PlayerState): void => {
  if (!session) return;
  if (state === "playing") {
    if (session.playingSince === null) session.playingSince = Date.now();
  } else {
    settle();
  }
};

export const onCorePlayerEnded = (): void => {
  finalize();
};
