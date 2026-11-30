import type { Platform } from "../types/platform";
import type { MusicUrlReq } from "../types/plugin";
import type { Track, TrackSource } from "../types/player";

const PLATFORM_TO_PLUGIN_SOURCE: Partial<Record<Platform, string>> = {
  netease: "wy",
  qqmusic: "tx",
  kugou: "kg",
};

export const pluginPlaybackSource = (source: TrackSource): string | null =>
  PLATFORM_TO_PLUGIN_SOURCE[source as Platform] ?? null;

export const buildPluginPlaybackMusicInfo = (
  track: Track,
  pluginSource: string,
): MusicUrlReq["musicInfo"] => {
  const totalSec = track.duration > 0 ? Math.round(track.duration / 1000) : 0;
  const interval =
    totalSec > 0
      ? `${Math.floor(totalSec / 60)
          .toString()
          .padStart(2, "0")}:${(totalSec % 60).toString().padStart(2, "0")}`
      : null;
  const singer = track.artists.map((artist) => artist.name).join("/");
  const songId = track.id;
  const isHash = songId.length === 32 && /^[0-9a-fA-F]{32}$/.test(songId);
  const hash = isHash || track.source === "kugou" ? songId : "";
  const albumId = track.album?.id ?? "";
  const albumName = track.album?.name ?? "";
  const picUrl = track.cover ?? null;

  return {
    id: songId,
    songmid: songId,
    songId,
    name: track.title,
    singer,
    source: pluginSource,
    interval,
    img: picUrl,
    hash,
    albumId,
    albumName,
    meta: {
      songId,
      albumName,
      albumId,
      picUrl,
      hash,
    },
  };
};
