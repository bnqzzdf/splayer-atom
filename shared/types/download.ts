
import type { Track } from "./player";
import type { PluginQuality } from "./plugin";

export type DownloadLyricFormat = "lrc" | "enhanced-lrc";

export type DownloadFolderScheme = "none" | "album" | "album-disc";

export type DownloadStatus =
  "queued" | "downloading" | "done" | "failed" | "canceled" | "interrupted";

export interface DownloadTagOptions {
  embedCover: boolean;
  embedMeta: boolean;
  embedLyric: boolean;
  writeLrc: boolean;
  saveTtml: boolean;
}

export interface DownloadRequest {
  destination: "core";
  taskId: string;
  track: Track;
  qualityLevel: PluginQuality;
  url?: string;
  declaredFormat?: string;
  declaredSize?: number;
  coverUrl?: string;
  lyricText?: string;
  ttmlText?: string;
  tagOptions: DownloadTagOptions;
  usePlaybackForDownload: boolean;
  lyricFileFormat: DownloadLyricFormat;
}

export interface DownloadTask {
  taskId: string;
  status: DownloadStatus;
  track: Track;
  qualityLevel: PluginQuality;
  received: number;
  total: number;
  filePath?: string;
  errorCode?: string;
  tagWarning?: boolean;
  createdAt: number;
  finishedAt?: number;
}

export interface DownloadProgress {
  taskId: string;
  received: number;
  total: number;
}

export interface EnqueueResult {
  ok: boolean;
  reason?: "queued" | "downloaded";
}

export interface DownloadApi {
  start: (req: DownloadRequest) => Promise<EnqueueResult>;
  startMany: (reqs: DownloadRequest[]) => Promise<EnqueueResult[]>;
  cancel: (taskId: string) => Promise<void>;
  retry: (req: DownloadRequest) => Promise<EnqueueResult>;
  remove: (taskId: string) => Promise<void>;
  clearFinished: () => Promise<void>;
  list: () => Promise<DownloadTask[]>;
  getDir: () => Promise<string>;
  setDir: (dir: string) => Promise<string>;
  resetDir: () => Promise<string>;
}
