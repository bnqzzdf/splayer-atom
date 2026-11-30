import type { Track } from "./player";

export type PlaylistType = "local";

export interface PlaylistSummary {
  id: string;
  type: PlaylistType;
  title: string;
  description?: string;
  cover?: string;
  trackCount: number;
  createTime: number;
  updateTime: number;
}

export interface PlaylistDetail extends PlaylistSummary {
  tracks: Track[];
}

export interface PlaylistCreateInput {
  type: PlaylistType;
  title: string;
  description?: string;
}

export interface PlaylistUpdateInput {
  title?: string;
  description?: string;
  cover?: string;
}

export interface LegacyPlaylistRecord {
  id: string;
  title: string;
  description?: string;
  cover?: string;
  trackIds: string[];
  createTime?: number;
  updateTime?: number;
}

export interface PlaylistApi {
  list: () => Promise<PlaylistSummary[]>;
  get: (id: string) => Promise<PlaylistDetail | null>;
  create: (input: PlaylistCreateInput) => Promise<PlaylistSummary>;
  update: (id: string, input: PlaylistUpdateInput) => Promise<PlaylistSummary | null>;
  remove: (id: string) => Promise<void>;
  addTracks: (id: string, trackIds: string[]) => Promise<number>;
  removeTracks: (id: string, trackIds: string[]) => Promise<number>;
  importLegacy: (records: LegacyPlaylistRecord[]) => Promise<void>;
  clear: () => Promise<void>;
}
