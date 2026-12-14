import type { LyricFormat } from "./lyrics";
import type { Platform } from "./platform";
import type { PersonalFmOptions } from "./personalFm";

export type PlayerState = "idle" | "loading" | "playing" | "paused" | "stopped";

export type RepeatMode = "off" | "list" | "one" | "work";

export type ShuffleMode = "off" | "on";

export type TrackSource = "local" | "streaming" | Platform;

export type PlaybackOriginType =
  | "track"
  | "playlist"
  | "album"
  | "artist"
  | "radio"
  | "rank"
  | "page"
  | "work"
  | "recording"
  | "composer"
  | "performer"
  | "folder";

export interface PlaybackContext {
  provider?: TrackSource;
  originId: string;
  originType: PlaybackOriginType;
  originName?: string;
}

export interface Artist {
  id?: string;
  name: string;
  avatar?: string;
  albumCount?: number;
}

export interface Album {
  id?: string;
  name: string;
  cover?: string;
  artist?: string;
  trackCount?: number;
  year?: number;
}

export interface Playlist {
  id?: string;
  name: string;
  cover?: string;
  description?: string;
  trackCount?: number;
  owner?: string;
}

export interface AudioQuality {
  sampleRate: number;
  channels: number;
  bitsPerSample: number;
  bitRate: number;
  codec: string;
}

export type TrackFee = 0 | 1 | 4 | 8;

export interface Track {
  id: string;
  extId?: string;
  mediaId?: string;
  source: TrackSource;
  path?: string;
  cuePath?: string;
  cueAudioPath?: string;
  cueStartMs?: number;
  cueEndMs?: number;
  cueStartFrame75?: number;
  cueEndFrame75?: number;
  serverId?: string;
  originalId?: string;
  title: string;
  comment?: string;
  artists: Artist[];
  album?: Album;
  track?: number;
  disc?: number;
  duration: number;
  cover?: string;
  coverOriginal?: string;
  fileSize?: number;
  mtime?: number;
  ctime?: number;
  quality?: AudioQuality;
  fee?: TrackFee;
  cloud?: boolean;
  composer?: string;
  workId?: string;
  workTitle?: string;
  movementTitle?: string;
  movementNumber?: number;
  movementTotal?: number;
  conductor?: string;
  ensemble?: string;
  discSubtitle?: string;
  label?: string;
  catalogNumber?: string;
  recordingDate?: string;
  genre?: string;
}

export interface PlaybackQueueItem {
  track: Track;
  context?: PlaybackContext;
  groupId?: string;
  groupTitle?: string;
  workId?: string;
}

export interface TrackDetail {
  quality: AudioQuality;
  embeddedLyric?: string;
  externalLyrics: { format: LyricFormat; path: string }[];
}

export interface MediaInfo {
  title?: string;
  artists?: Artist[];
  album?: Album;
  duration: number;
  cover?: string;
  quality?: AudioQuality;
}

export interface LoadResult {
  detail: TrackDetail;
  mediaInfo: MediaInfo;
}

export interface LoadOptions {
  autoPlay?: boolean;
  meta?: Track;
  context?: PlaybackContext;
}

export type PlayWorkAction = "replace" | "play-next" | "append";

export interface PlayWorkRequest {
  tracks: Track[];
  workId?: string;
  workTitle?: string;
  startIndex?: number;
  action: PlayWorkAction;
  autoPlay?: boolean;
  context?: PlaybackContext;
}

export interface MoveQueueGroupRequest {
  groupId: string;
  toIndex: number;
}

export type PlaybackAutoCloseWaitMode = "none" | "track" | "work";

export interface PlaybackAutoCloseSnapshot {
  enabled: boolean;
  duration: number;
  endTime: number;
  waitSongEnd: boolean;
  waitMode?: PlaybackAutoCloseWaitMode;
  pendingStopOnEnd: boolean;
}

export type PlaybackSessionMode = "queue" | "personalFm";

export interface PlaybackSessionSnapshot {
  active: boolean;
  mode: PlaybackSessionMode;
  personalFmOptions?: PersonalFmOptions;
  queue: PlaybackQueueItem[];
  originalQueue: PlaybackQueueItem[] | null;
  index: number;
  current: Track | null;
  repeat: RepeatMode;
  shuffle: ShuffleMode;
  autoClose?: PlaybackAutoCloseSnapshot;
}

export type PlayerOutputPath = "exact-pcm" | "native-dsd" | "decoded-pcm" | "processed-pcm" | null;

export type PlayerSignalPathTransport =
  | "diretta"
  | "alsa-direct"
  | "alsa-processed"
  | "upnp"
  | "squeezelite";

export interface PlayerSignalPath {
  transport: PlayerSignalPathTransport;
  bitPerfect: boolean;
  path: PlayerOutputPath | null;
  inputCodec?: string;
  inputSampleRate?: number;
  inputBitsPerSample?: number;
  inputChannels?: number;
  isCue?: boolean;
  isSacd?: boolean;
}

export interface PlayerOutputStatus {
  deviceId: string | null;
  path: PlayerOutputPath;
  sampleProcessingAvailable: boolean;
  signalPath?: PlayerSignalPath;
}

export interface PlayerStatus {
  state: PlayerState;
  position: number;
  duration: number;
  volume: number;
  speed: number;
  isFinished: boolean;
  output: PlayerOutputStatus;
}

export interface AudioDevice {
  id: string;
  name: string;
  interfaceName?: string;
  isDefault: boolean;
}

export type PlayerEvent =
  | { type: "status"; data: PlayerStatus }
  | {
      type: "trackLoaded";
      data: {
        track: Track;
        context?: PlaybackContext;
        source: string;
        autoPlay: boolean;
        detail?: TrackDetail;
        mediaInfo?: MediaInfo;
      };
    }
  | { type: "position"; data: { position: number; duration: number } }
  | { type: "seek"; data: { position: number } }
  | { type: "ended" }
  | { type: "directTrackBoundary"; data: { duration: number; generation: number } }
  | { type: "processedTrackBoundary"; data: { duration: number; generation: number } }
  | { type: "sourceError" }
  | { type: "play" }
  | { type: "pause" }
  | { type: "next" }
  | { type: "prev" }
  | { type: "playTrack"; data: { track: Track } }
  | { type: "setShuffle"; data: { mode: ShuffleMode } }
  | { type: "setRepeat"; data: { mode: RepeatMode } }
  | { type: "addToQueue"; data: { tracks: Track[]; position: "next" | "end" } }
  | { type: "toggleLike" }
  | { type: "error"; data: { error: string } }
  | { type: "deviceChanged"; data: { defaultDevice: string | null } }
  | { type: "session"; data: PlaybackSessionSnapshot };

export interface IpcResponse<T = void> {
  success: boolean;
  data?: T;
  error?: string;
}

export interface PlaybackStageResult {
  staged: boolean;
  detail?: TrackDetail;
  mediaInfo?: MediaInfo;
}

export interface PlayerApi {
  getSession: () => Promise<IpcResponse<PlaybackSessionSnapshot>>;
  reloadSessionCurrent: (forcePlay?: boolean) => Promise<IpcResponse<boolean>>;
  migrateLegacySessionQueue: (
    items: PlaybackQueueItem[],
    originalItems: PlaybackQueueItem[] | null,
    index: number,
    repeat: RepeatMode,
    shuffle: ShuffleMode,
  ) => Promise<IpcResponse<PlaybackSessionSnapshot>>;
  replaceSessionQueue: (
    items: PlaybackQueueItem[],
    startIndex?: number,
    autoPlay?: boolean,
    loadCurrent?: boolean,
  ) => Promise<IpcResponse<PlaybackSessionSnapshot>>;
  appendSessionQueue: (items: PlaybackQueueItem[]) => Promise<IpcResponse<PlaybackSessionSnapshot>>;
  insertSessionQueue: (
    items: PlaybackQueueItem[],
    index: number,
  ) => Promise<IpcResponse<PlaybackSessionSnapshot>>;
  removeSessionQueueIndex: (
    index: number,
    loadCurrent?: boolean,
  ) => Promise<IpcResponse<PlaybackSessionSnapshot>>;
  selectSessionIndex: (
    index: number,
    loadCurrent?: boolean,
    autoPlay?: boolean,
  ) => Promise<IpcResponse<PlaybackSessionSnapshot>>;
  nextSession: (loadCurrent?: boolean) => Promise<IpcResponse<PlaybackSessionSnapshot>>;
  prevSession: (loadCurrent?: boolean) => Promise<IpcResponse<PlaybackSessionSnapshot>>;
  updateSessionQueueItem: (
    index: number,
    item: PlaybackQueueItem,
  ) => Promise<IpcResponse<PlaybackSessionSnapshot>>;
  moveSessionQueue: (
    fromIndex: number,
    toIndex: number,
  ) => Promise<IpcResponse<PlaybackSessionSnapshot>>;
  removeSessionServerTracks: (serverId: string) => Promise<IpcResponse<PlaybackSessionSnapshot>>;
  updateSessionQueueTracks: (tracks: Track[]) => Promise<IpcResponse<PlaybackSessionSnapshot>>;
  clearSessionQueue: (stop?: boolean) => Promise<IpcResponse<PlaybackSessionSnapshot>>;
  setSessionRepeat: (mode: RepeatMode) => Promise<IpcResponse<PlaybackSessionSnapshot>>;
  setSessionShuffle: (mode: ShuffleMode) => Promise<IpcResponse<PlaybackSessionSnapshot>>;
  startPersonalFm: (
    options?: PersonalFmOptions,
    autoPlay?: boolean,
  ) => Promise<IpcResponse<PlaybackSessionSnapshot>>;
  dislikePersonalFm: (playedSec?: number) => Promise<IpcResponse<PlaybackSessionSnapshot>>;
  setSessionAutoClose: (
    durationMin: number,
    waitSongEnd: boolean,
  ) => Promise<IpcResponse<PlaybackSessionSnapshot>>;
  cancelSessionAutoClose: () => Promise<IpcResponse<PlaybackSessionSnapshot>>;
  setVolume: (volume: number) => Promise<IpcResponse>;
  getStatus: () => Promise<IpcResponse<PlayerStatus>>;
  setFadeDuration: (ms: number) => Promise<IpcResponse>;
  getCoverRaw: () => Promise<IpcResponse<string | null>>;
  readLyricFile: (filePath: string) => Promise<IpcResponse<string>>;
  setNormalizationEnabled: (enabled: boolean) => Promise<IpcResponse>;
  setEqualizerEnabled: (enabled: boolean) => Promise<IpcResponse>;
  setEqualizerBands: (gainsDb: number[]) => Promise<IpcResponse>;
  setPreampGain: (preampDb: number) => Promise<IpcResponse>;
  setSpeed: (speed: number) => Promise<IpcResponse>;
  setPitch: (semitones: number) => Promise<IpcResponse>;
  setPitchSync: (sync: boolean) => Promise<IpcResponse>;
  getOutputDevices: () => Promise<IpcResponse<AudioDevice[]>>;
  setOutputDevice: (deviceId: string | null) => Promise<IpcResponse>;
}
