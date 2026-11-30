
import type { Track } from "@shared/types/player";
import type {
  MusicLyricRes,
  MusicPicRes,
  MusicSearchCandidate,
  PluginMatchCoverArgs,
  PluginMatchLyricArgs,
} from "@shared/types/plugin";
import { pluginRegistry, type PluginRuntime } from "./registry";
import { callMusicLyric, callMusicPic, callMusicSearch } from "./router";
import { pickBestCandidate, type LyricCandidate } from "@main/apis/common/lyric/utils";
import { pluginLog } from "@main/utils/logger";

const PLATFORM_TO_PLUGIN_SOURCE: Record<string, string> = {
  netease: "wy",
  qqmusic: "tx",
  kugou: "kg",
};

const findMatch = async (
  rt: PluginRuntime,
  source: string,
  track: Track,
): Promise<MusicSearchCandidate | null> => {
  if (PLATFORM_TO_PLUGIN_SOURCE[track.source] === source && track.id) {
    return {
      id: track.id,
      name: track.title,
      singer: track.artists.map((artist) => artist.name).join("/"),
      album: track.album?.name,
      durationMs: track.duration,
    };
  }
  const keyword = `${track.title} ${track.artists.map((artist) => artist.name).join(" ")}`.trim();
  if (!keyword) return null;
  const res = await callMusicSearch(rt, { source, keyword });
  const list = res?.list ?? [];
  if (list.length === 0) return null;
  const candidates: LyricCandidate<MusicSearchCandidate>[] = list.map((item) => ({
    name: item.name,
    artist: item.singer ?? "",
    album: item.album,
    duration: item.durationMs,
    extra: item,
  }));
  return pickBestCandidate(candidates, track)?.extra ?? null;
};

export const matchLyric = async (args: PluginMatchLyricArgs): Promise<MusicLyricRes | null> => {
  const rt = pluginRegistry.getRuntime(args.pluginId);
  if (!rt || rt.status.state !== "ready") return null;
  try {
    const musicInfo = await findMatch(rt, args.source, args.track);
    if (!musicInfo) return null;
    const lyric = await callMusicLyric(rt, { source: args.source, musicInfo });
    return lyric?.lyric ? lyric : null;
  } catch (err) {
    pluginLog.warn("matchLyric failed", args.pluginId, args.source, (err as Error)?.message);
    return null;
  }
};

export const matchCover = async (args: PluginMatchCoverArgs): Promise<MusicPicRes | null> => {
  const rt = pluginRegistry.getRuntime(args.pluginId);
  if (!rt || rt.status.state !== "ready") return null;
  try {
    const musicInfo = await findMatch(rt, args.source, args.track);
    if (!musicInfo) return null;
    const pic = await callMusicPic(rt, { source: args.source, musicInfo });
    return pic?.url ? pic : null;
  } catch (err) {
    pluginLog.warn("matchCover failed", args.pluginId, args.source, (err as Error)?.message);
    return null;
  }
};
