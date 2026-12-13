export type ListenBrainzRuntimeState =
  "disabled" | "starting" | "unconfigured" | "ready" | "retrying" | "auth_error" | "error";

export interface ListenBrainzStatus {
  enabled: boolean;
  sendNowPlaying: boolean;
  linked: boolean;
  account: string | null;
  state: ListenBrainzRuntimeState;
  pending: number;
  dead: number;
  lastError: string | null;
  processActive: boolean;
}

export interface ListenBrainzTrackSnapshot {
  artistName: string;
  trackName: string;
  releaseName?: string;
  durationMs: number;
  trackNumber?: number;
  listenedAt: number;
  recordingMbid?: string;
  releaseMbid?: string;
  workMbids?: string[];
}
