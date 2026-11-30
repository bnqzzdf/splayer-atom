import type { Album, Artist, Playlist, Track } from "./player";

export type StreamingServerType =
  "subsonic" | "navidrome" | "opensubsonic" | "airsonic" | "gonic" | "lms" | "jellyfin" | "emby";

export interface StreamingServerConfig {
  id: string;
  name: string;
  type: StreamingServerType;
  url: string;
  username: string;
  hasPassword: boolean;
  lastConnected?: number;
}

export interface StreamingRuntimeConfig extends StreamingServerConfig {
  password: string;
  accessToken?: string;
  userId?: string;
}

export interface StreamingServerInput {
  name: string;
  type: StreamingServerType;
  url: string;
  username: string;
  password: string;
}

export type StreamingErrorCode = "auth" | "network" | "protocol" | "unknown";

export interface StreamingConnectionStatus {
  connected: boolean;
  error?: string;
  errorCode?: StreamingErrorCode;
}

export interface StreamingConfigSnapshot {
  servers: StreamingServerConfig[];
  activeServerId: string | null;
  connectionStatus: StreamingConnectionStatus;
}

export interface StreamingPingResult {
  ok: boolean;
  version?: string;
  error?: string;
  code?: StreamingErrorCode;
}

export type StreamingConnectResult =
  | { ok: true; server: StreamingServerConfig }
  | { ok: false; error: string; code: StreamingErrorCode };

export interface StreamingListParams {
  offset?: number;
  limit?: number;
}

export interface StreamingSearchResult {
  songs: Track[];
  albums: Album[];
  artists: Artist[];
  playlists: Playlist[];
}

export interface StreamingLibrarySnapshot {
  songs: Track[];
  albums: Album[];
  artists: Artist[];
  playlists: Playlist[];
}
