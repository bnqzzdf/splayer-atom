import type { Track, TrackSource } from "@shared/types/player";

export interface CoverItem {
  id: string;
  title: string;
  cover?: string;
  subtitle?: string;
  trackCount: number;
  badge?: string;
}

export interface ArtistProfile {
  id: string;
  name: string;
  avatar?: string;
  source: TrackSource;
  tracks: Track[];
  albums: CoverItem[];
  playlists?: CoverItem[];
  trackCount: number;
  albumCount: number;
}
