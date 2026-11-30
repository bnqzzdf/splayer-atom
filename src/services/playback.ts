
import { useStatusStore } from "@/stores/status";

let currentTimeMs = 0;

let totalDurationMs = 0;

let lastSyncAt = 0;

let hasSynced = false;

let playing = false;

let seeking = false;

let resyncPending = false;

let speed = 1.0;

const SYNC_TOLERANCE_MS = 1000;

const SYNC_CONVERGE_RATE = 0.2;

export const isPlaying = (): boolean => {
  try {
    const status = useStatusStore();
    return status.isPlaying || playing;
  } catch {
    return playing;
  }
};

export const getCurrentTime = (): number => {
  const isCurrentlyPlaying = isPlaying();
  let baseMs = currentTimeMs;
  try {
    const status = useStatusStore();
    if (status.position > 0 && Math.abs(status.position - currentTimeMs) > 2000) {
      baseMs = status.position;
      currentTimeMs = baseMs;
    }
  } catch {}
  if (!isCurrentlyPlaying || seeking) return baseMs;
  const elapsed = hasSynced ? performance.now() - lastSyncAt : 0;
  const maxDur = totalDurationMs > 0 ? totalDurationMs : Number.MAX_SAFE_INTEGER;
  return Math.min(baseMs + elapsed * speed, maxDur);
};

export const getDuration = (): number => {
  if (totalDurationMs > 0) return totalDurationMs;
  try {
    return useStatusStore().duration;
  } catch {
    return 0;
  }
};

export const setCurrentTime = (ms: number, options: { force?: boolean } = {}): number => {
  if (!options.force && !resyncPending && !seeking && totalDurationMs > 0) {
    const interpolated = getCurrentTime();
    if (Math.abs(interpolated - ms) < SYNC_TOLERANCE_MS) {
      currentTimeMs = interpolated + (ms - interpolated) * SYNC_CONVERGE_RATE;
      lastSyncAt = performance.now();
      hasSynced = true;
      return currentTimeMs;
    }
  }
  resyncPending = false;
  currentTimeMs = ms;
  lastSyncAt = performance.now();
  hasSynced = true;
  return ms;
};

export const setSeeking = (value: boolean): void => {
  seeking = value;
  if (!value) lastSyncAt = performance.now();
};

export const setDuration = (ms: number): void => {
  totalDurationMs = ms;
};

export const setPlaying = (value: boolean): void => {
  if (value === playing) return;
  if (!value) currentTimeMs = getCurrentTime();
  lastSyncAt = performance.now();
  playing = value;
  resyncPending = true;
};

export const setSpeed = (value: number): void => {
  if (value === speed) return;
  if (playing && !seeking) {
    currentTimeMs = getCurrentTime();
    lastSyncAt = performance.now();
  }
  speed = value;
};

export const reset = (): void => {
  currentTimeMs = 0;
  totalDurationMs = 0;
  lastSyncAt = 0;
  hasSynced = false;
  playing = false;
  seeking = false;
  resyncPending = false;
};
