import path from "node:path";
import type { Track } from "@shared/types/player";

export const SACD_VIRTUAL_PATH = /^(.*\.iso)\|Track(\d+)\|/i;

export interface SacdVirtualPath {
  isoPath: string;
  trackNum: number;
}

export const parseSacdVirtualPath = (value: string | undefined): SacdVirtualPath | null => {
  if (!value) return null;
  const match = SACD_VIRTUAL_PATH.exec(value);
  if (!match) return null;
  const trackNum = Number(match[2]);
  if (!Number.isInteger(trackNum) || trackNum <= 0) return null;
  return { isoPath: match[1], trackNum };
};

export const sacdIsoPathFromVirtual = (value: string | undefined): string | null => {
  return parseSacdVirtualPath(value)?.isoPath ?? null;
};

export const localTrackContainerPath = (track: Pick<Track, "path" | "cuePath">): string | null => {
  if (track.cuePath) return path.resolve(track.cuePath);
  const source = sacdIsoPathFromVirtual(track.path);
  if (source) return path.resolve(source);
  return track.path ? path.resolve(track.path) : null;
};
