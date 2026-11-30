import type { Track, TrackDetail, PlayerState } from "@shared/types/player";
import type { LyricData } from "@shared/types/lyrics";
import { lyricOffsetSourceKey } from "@shared/types/lyrics";
import type { NowPlayingSnapshot, NowPlayingLyricOffsetSync } from "@shared/types/nowPlaying";
import { store } from "@main/store";
import { publishCoreControlEvent } from "@main/services/coreControlEvents";

let currentTrack: Track | null = null;
let currentDetail: TrackDetail | null = null;
let lastPosition = 0;
let lastPositionAt = 0;
let playing = false;
let playState: PlayerState = "idle";
let playSpeed = 1.0;

const emitLyricOffsetChange = (data: NowPlayingLyricOffsetSync): void => {
  publishCoreControlEvent({ type: "lyricOffset", data });
};

const offsetKey = (trackId: string, source: LyricData): string => {
  const sourceKey = lyricOffsetSourceKey(source);
  return sourceKey ? `${trackId}|${sourceKey}` : trackId;
};

const readOffset = (trackId: string | null | undefined, source: LyricData): number => {
  if (!trackId) return 0;
  return store.get("player.lyricOffsets")?.[offsetKey(trackId, source)] ?? 0;
};

export const update = (track: Track | null, detail: TrackDetail | null = null): void => {
  const trackChanged = (currentTrack?.id ?? null) !== (track?.id ?? null);
  currentTrack = track;
  currentDetail = detail;
  if (trackChanged) {
    lastPosition = 0;
    lastPositionAt = Date.now();
  }
};

export const onPosition = (positionMs: number, isPlaying: boolean): void => {
  lastPosition = positionMs;
  lastPositionAt = Date.now();
  playing = isPlaying;
  if (isPlaying) playState = "playing";
};

export const onPlayStateChange = (state: PlayerState): void => {
  playState = state;
  playing = state === "playing";
};

export const onSpeedChange = (speed: number): void => {
  playSpeed = Number.isFinite(speed) ? speed : 1.0;
};

const LYRIC_OFFSET_LIMIT_MS = 60_000;

export const setLyricOffset = (trackId: string, source: LyricData, offsetMs: number): void => {
  if (!trackId) return;
  const normalized = Number.isFinite(offsetMs) ? Math.trunc(offsetMs) : 0;
  const value = Math.max(-LYRIC_OFFSET_LIMIT_MS, Math.min(LYRIC_OFFSET_LIMIT_MS, normalized));
  const key = offsetKey(trackId, source);
  const map = { ...(store.get("player.lyricOffsets") ?? {}) };
  if (value === 0) delete map[key];
  else map[key] = value;
  store.set("player.lyricOffsets", map);
  emitLyricOffsetChange({ trackId, source, offsetMs: value });
};

export const getLyricOffset = (trackId: string, source: LyricData): number =>
  readOffset(trackId, source);

export const snapshot = (): NowPlayingSnapshot => ({
  track: currentTrack,
  detail: currentDetail,
  position: lastPosition,
  playing,
  state: playState,
  speed: playSpeed,
  sendTimestamp: lastPositionAt || Date.now(),
});

export const lightSnapshot = snapshot;

export const clear = (): void => {
  currentTrack = null;
  currentDetail = null;
};
