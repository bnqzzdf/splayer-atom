import type { Track } from "./player";

export interface TrackTags {
  title?: string;
  artist?: string;
  album?: string;
  albumArtist?: string;
  year?: number;
  genre?: string;
  trackNumber?: number;
  discNumber?: number;
  lyrics?: string;
  hasCover: boolean;
}

export interface TagEditRequest {
  path: string;
  title?: string;
  artist?: string;
  album?: string;
  albumArtist?: string;
  year?: number;
  genre?: string;
  trackNumber?: number;
  discNumber?: number;
  lyrics?: string;
  coverPath?: string;
  coverUrl?: string;
}

export interface TagWriteOutcome {
  path: string;
  success: boolean;
  error?: string;
  track?: Track;
}
