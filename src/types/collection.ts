import type { Track, Artist, TrackSource } from "@shared/types/player";

export type ContentScope = "local" | "online";

export type CollectionType = "album" | "playlist" | "radio" | "cloud" | "rank";

export interface Collection {
  id: string;
  type: CollectionType;
  source: TrackSource;
  title: string;
  cover?: string;
  description?: string;
  creator?: string;
  artists?: Artist[];
  tracks: Track[];
  trackCount?: number;
  createTime?: number;
  updateTime?: number;
}
