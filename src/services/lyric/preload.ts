import type { Track } from "@shared/types/player";
import { useSettingsStore } from "@/stores/settings";
import { useStreamingStore } from "@/stores/streaming";
import { usePluginsStore } from "@/stores/plugins";
import { resolveLyricForPreload, type ResolvedLyric } from "./resolve";

type PreloadedLyricResult = { hit: false } | { hit: true; lyric: ResolvedLyric };

interface PreloadedLyric {
  trackKey: string;
  contextKey: string;
  controller: { cancelled: boolean };
  result: Promise<ResolvedLyric | null | undefined>;
}

let preloaded: PreloadedLyric | null = null;

const buildTrackKey = (track: Track): string =>
  JSON.stringify([
    track.source,
    track.serverId ?? "",
    track.originalId ?? "",
    track.id,
    track.extId ?? "",
    track.title,
    track.artists.map((artist) => artist.name),
  ]);

const buildContextKey = (): string => {
  const settings = useSettingsStore();
  const streaming = useStreamingStore();
  const plugins = usePluginsStore();
  return JSON.stringify([
    settings.lyric.lyricSourcePreference,
    settings.lyric.lyricSourceOrder,
    settings.lyric.lyricFormatOrder,
    settings.lyric.smartPreferOnline,
    settings.lyric.preferPluginLyric,
    settings.system.lyric.enableOnlineTTMLLyric,
    settings.system.localLyric.enableLocalTTMLOverride,
    settings.system.localLyric.repoDir,
    streaming.activeServerId ?? "",
    plugins.list.map((plugin) => [
      plugin.manifest.id,
      plugin.enabled,
      plugin.status.state,
      plugin.status.state === "ready" ? plugin.status.sources : null,
    ]),
  ]);
};

export const invalidatePreloadedLyric = (): void => {
  if (preloaded) preloaded.controller.cancelled = true;
  preloaded = null;
};

export const preloadLyricForTrack = (track: Track): void => {
  if (track.source === "local") {
    invalidatePreloadedLyric();
    return;
  }
  const trackKey = buildTrackKey(track);
  const contextKey = buildContextKey();
  if (preloaded?.trackKey === trackKey && preloaded.contextKey === contextKey) return;
  invalidatePreloadedLyric();
  const controller = { cancelled: false };
  const result = resolveLyricForPreload(track, () => !controller.cancelled).catch((err) => {
    console.warn("[lyricPreload] 歌词预载失败:", err);
    return undefined;
  });
  preloaded = { trackKey, contextKey, controller, result };
};

export const consumePreloadedLyric = async (track: Track): Promise<PreloadedLyricResult> => {
  const current = preloaded;
  if (
    !current ||
    current.trackKey !== buildTrackKey(track) ||
    current.contextKey !== buildContextKey()
  ) {
    invalidatePreloadedLyric();
    return { hit: false };
  }
  preloaded = null;
  const lyric = await current.result;
  return lyric ? { hit: true, lyric } : { hit: false };
};
