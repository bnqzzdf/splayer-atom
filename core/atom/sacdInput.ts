import { fileURLToPath } from "node:url";
import { parseSacdVirtualPath } from "@main/utils/localPhysicalSource";

export interface SacdPlaybackSource {
  isoPath: string;
  trackNum: number;
}

const localPath = (source: string): string =>
  source.startsWith("file:") ? fileURLToPath(source) : source;

export const parseSacdPlaybackSource = (
  source: string,
  trackNumHint?: number | null,
): SacdPlaybackSource | null => {
  const local = localPath(source);
  const virtual = parseSacdVirtualPath(local);
  if (virtual) return virtual;
  if (!/\.iso$/i.test(local)) return null;
  const trackNum = trackNumHint ?? 1;
  return Number.isInteger(trackNum) && trackNum > 0 ? { isoPath: local, trackNum } : null;
};

export const toNativeSacdPlaybackSource = (
  source: string,
  trackNumHint?: number | null,
  durationMs = 0,
): string | null => {
  const local = localPath(source);
  if (parseSacdVirtualPath(local)) return local;
  const parsed = parseSacdPlaybackSource(local, trackNumHint);
  if (!parsed) return null;
  const duration = Math.max(0, durationMs) / 1000;
  return `${parsed.isoPath}|Track${String(parsed.trackNum).padStart(2, "0")}|${duration.toFixed(3)}|0|0`;
};
