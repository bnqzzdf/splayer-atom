
import type { Track } from "@shared/types/player";
import type { LyricFormat, LyricInput } from "@shared/types/lyrics";
import { isPlatform } from "@shared/types/platform";
import { buildDownloadLyric } from "@/utils/lyric/serialize";
import {
  isBetterFormat,
  isPluginLyricPreferred,
  resolveLocalRepoLyric,
  resolveOnlineByPreference,
  resolvePluginLyric,
  resolveStreamingByPreference,
  resolveTTMLOverlay,
  type OnlineResult,
  type ResolvedLyric,
} from "@/services/lyric/resolve";

export interface DownloadLyric extends LyricInput {
  format: LyricFormat;
}

const toDownloadLyric = (lyric: ResolvedLyric): DownloadLyric => ({
  format: lyric.source.format,
  ...lyric.input,
});

const toUsableDownloadLyric = (lyric: ResolvedLyric | null): DownloadLyric | null => {
  if (!lyric) return null;
  const downloadLyric = toDownloadLyric(lyric);
  try {
    const hasContent =
      buildDownloadLyric(downloadLyric, downloadLyric.format, "lrc") ||
      buildDownloadLyric(downloadLyric, downloadLyric.format, "ttml");
    return hasContent ? downloadLyric : null;
  } catch {
    return null;
  }
};

const resolveOnlineDownloadLyric = async (
  track: Track,
  online: OnlineResult | null,
): Promise<DownloadLyric | null> => {
  if (!online) return null;
  let ttml: ResolvedLyric | null = null;
  try {
    ttml = await resolveTTMLOverlay(track, online);
  } catch {
  }
  return (
    toUsableDownloadLyric(ttml) ??
    toUsableDownloadLyric({ source: online.source, input: online.input })
  );
};

const resolveStreamingDownloadLyric = async (
  track: Track,
  lyric: ResolvedLyric | null,
): Promise<DownloadLyric | null> => {
  if (!lyric) return null;
  if (lyric.source.source === "online" && lyric.source.platform) {
    return resolveOnlineDownloadLyric(track, {
      source: {
        source: "online",
        format: lyric.source.format,
        platform: lyric.source.platform,
      },
      input: lyric.input,
    });
  }
  return toUsableDownloadLyric(lyric);
};

export const resolveDownloadLyric = async (track: Track): Promise<DownloadLyric | null> => {
  const local = toUsableDownloadLyric(await resolveLocalRepoLyric(track));
  if (local) return local;

  if (track.source === "streaming") {
    const pluginTask = isPluginLyricPreferred() ? resolvePluginLyric(track) : null;
    const streaming = await resolveStreamingDownloadLyric(
      track,
      await resolveStreamingByPreference(track),
    );
    if (pluginTask) {
      const plugin = toUsableDownloadLyric(await pluginTask);
      if (plugin && isBetterFormat(plugin.format, streaming?.format ?? null)) return plugin;
      return streaming ?? plugin ?? null;
    }
    return streaming ?? toUsableDownloadLyric(await resolvePluginLyric(track));
  }

  if (isPlatform(track.source)) {
    const pluginTask = isPluginLyricPreferred() ? resolvePluginLyric(track) : null;
    const online = await resolveOnlineByPreference(track, { hasLocal: false, localFormat: null });
    const onlineLyric = await resolveOnlineDownloadLyric(track, online);
    if (pluginTask) {
      const plugin = toUsableDownloadLyric(await pluginTask);
      if (plugin && isBetterFormat(plugin.format, onlineLyric?.format ?? null)) return plugin;
      return onlineLyric ?? plugin ?? null;
    }
    return onlineLyric ?? toUsableDownloadLyric(await resolvePluginLyric(track));
  }

  return null;
};
