import type { Track, TrackDetail, PlayerState } from "./player";
import type { LyricData } from "./lyrics";
import type { AlbumMaterialItem } from "./library";

export interface NowPlayingWorkMovement {
  trackId: string;
  queueIndex: number;
  title: string;
  movementTitle?: string;
  movementNumber?: number;
  duration: number;
}

export interface NowPlayingWorkContext {
  workId?: string;
  workTitle?: string;
  composerId?: string;
  composer?: string;
  catalogNumber?: string;
  workRecordingCount?: number;
  movementIndex: number;
  movementTotal: number;
  conductors: string[];
  ensembles: string[];
  soloists: string[];
  recordingDate?: string;
  label?: string;
  albumCatalogNumber?: string;
  discSubtitle?: string;
  movements: NowPlayingWorkMovement[];
  materials: AlbumMaterialItem[];
}

export interface NowPlayingSnapshot {
  track: Track | null;
  detail: TrackDetail | null;
  workContext?: NowPlayingWorkContext | null;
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
