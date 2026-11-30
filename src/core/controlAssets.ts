import type { Track } from "@shared/types/player";
import { coreApiOrigin } from "@/core/controlClient";

const CORE_IMAGE_CACHE = /^\/cache\/(covers|artists|backgrounds)(?:\/|$)/;
const STREAMING_COVER_PATH = "/api/streaming/cover";

const isSameCorePort = (url: URL): boolean => {
  const current = new URL(coreApiOrigin);
  return url.port === current.port || url.port === "14558";
};

const coreCachePath = (value: string): string | null => {
  try {
    const url = new URL(value);
    if (!CORE_IMAGE_CACHE.test(url.pathname) || !isSameCorePort(url)) return null;
    return `${url.pathname}${url.search}`;
  } catch {
    return null;
  }
};

const streamingCoverPath = (value: string): string | null => {
  try {
    const url = new URL(value);
    if (url.protocol === "streaming-cover:" && url.hostname === "image") {
      return `${STREAMING_COVER_PATH}${url.search}`;
    }
    if (url.pathname !== STREAMING_COVER_PATH || !isSameCorePort(url)) return null;
    return `${url.pathname}${url.search}`;
  } catch {
    return null;
  }
};

export const webAssetUrl = (value: string | undefined): string | undefined => {
  if (!value) return value;
  if (value.startsWith("cache://")) {
    const rest = value.slice("cache://".length);
    return `${coreApiOrigin}/cache/${rest}`;
  }
  const streamingPath = streamingCoverPath(value);
  if (streamingPath) return `${coreApiOrigin}${streamingPath}`;
  const cachePath = coreCachePath(value);
  return cachePath ? `${coreApiOrigin}${cachePath}` : value;
};

export const controlAssetUrl = webAssetUrl;

export const serverAssetUrl = (value: string | undefined): string | undefined => {
  if (!value || value.startsWith("cache://") || value.startsWith("streaming-cover://"))
    return value;
  const streamingPath = streamingCoverPath(value);
  if (streamingPath) {
    const query = streamingPath.slice(STREAMING_COVER_PATH.length);
    return `streaming-cover://image${query}`;
  }
  const cachePath = coreCachePath(value);
  return cachePath ? `cache://${cachePath.slice("/cache/".length)}` : value;
};

export const mapTrack = (track: Track): Track => ({
  ...track,
  cover: controlAssetUrl(track.cover),
  coverOriginal: controlAssetUrl(track.coverOriginal),
});

export const toServerTrack = (track: Track): Track => ({
  ...track,
  cover: serverAssetUrl(track.cover),
  coverOriginal: serverAssetUrl(track.coverOriginal),
});
