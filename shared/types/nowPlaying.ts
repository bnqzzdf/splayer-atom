import type { Track, TrackDetail, PlayerState } from "./player";
import type { LyricData } from "./lyrics";

export interface NowPlayingSnapshot {
  track: Track | null;
  detail: TrackDetail | null;
  position: number;
  playing: boolean;
  state: PlayerState;
  speed: number;
  sendTimestamp: number;
}

export interface NowPlayingLyricOffsetSync {
  trackId: string;
  source: LyricData;
  offsetMs: number;
}
