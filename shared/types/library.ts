import type { IpcResponse, Track } from "./player";
import type { TrackTags, TagEditRequest, TagWriteOutcome } from "./tagEditor";

export interface AlbumSummary {
  id: string;
  name: string;
  cover?: string;
  artist: string;
  trackCount: number;
  year?: number;
  addedAt: number;
}

export interface ArtistSummary {
  name: string;
  trackCount: number;
  cover?: string;
}

export interface ScanProgress {
  phase: "scanning" | "done" | "error";
  stage?: "discovering" | "probing" | "finalizing";
  total: number;
  scanned: number;
  current?: string;
  error?: string;
  scopeDirs?: string[];
  incremental?: boolean;
  changed?: boolean;
}

export interface LibraryApi {
  scan: (incremental?: boolean) => Promise<IpcResponse>;
  cancelScan: () => Promise<IpcResponse>;
  getTracks: () => Promise<IpcResponse<Track[]>>;
  getAlbums: () => Promise<IpcResponse<AlbumSummary[]>>;
  getArtists: () => Promise<IpcResponse<ArtistSummary[]>>;
  getAlbumTracks: (albumId: string, albumName?: string) => Promise<IpcResponse<Track[]>>;
  getArtistTracks: (artistName: string) => Promise<IpcResponse<Track[]>>;
  getTracksByIds: (ids: string[]) => Promise<IpcResponse<Track[]>>;
  searchTracks: (query: string) => Promise<IpcResponse<Track[]>>;
  getTrackCount: () => Promise<IpcResponse<number>>;
  getRandomTrack: () => Promise<IpcResponse<Track | null>>;
  getRandomTracks: (limit: number) => Promise<IpcResponse<Track[]>>;
  getScanProgress: () => Promise<IpcResponse<ScanProgress>>;
  addScanDir: (dir: string) => Promise<IpcResponse<string>>;
  removeScanDir: (dir: string) => Promise<IpcResponse>;
  getScanDirs: () => Promise<IpcResponse<string[]>>;
  getLikedTrackIds: () => Promise<IpcResponse<string[]>>;
  setTrackLiked: (trackId: string, liked: boolean) => Promise<IpcResponse<string[]>>;
  importLikedTrackIds: (trackIds: string[]) => Promise<IpcResponse<string[]>>;
  readTags: (path: string) => Promise<IpcResponse<TrackTags>>;
  writeTags: (edits: TagEditRequest[]) => Promise<IpcResponse<TagWriteOutcome[]>>;
  fetchArtistAvatar: (artistName: string) => Promise<IpcResponse<string | null>>;
  prefetchArtistAvatars: (artistNames: string[]) => Promise<IpcResponse<Record<string, string>>>;
}
