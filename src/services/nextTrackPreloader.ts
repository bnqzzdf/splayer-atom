
import { getNextTrackCandidate } from "@/core/player/candidate";
import { invalidatePreloadedLyric, preloadLyricForTrack } from "@/services/lyric/preload";
import { useStatusStore } from "@/stores/status";
import { useSettingsStore } from "@/stores/settings";
import { useMediaStore } from "@/stores/media";
import * as queue from "@/stores/queue";

let pendingCover: HTMLImageElement | null = null;

const preloadCover = async (url: string): Promise<void> => {
  if (!url) return;
  if (pendingCover) pendingCover.src = "";
  const image = new Image();
  pendingCover = image;
  try {
    image.decoding = "async";
    image.src = url;
    await image.decode();
  } catch {
  } finally {
    if (pendingCover === image) pendingCover = null;
  }
};

const invalidateNextTrackPreload = (): void => {
  if (pendingCover) {
    pendingCover.src = "";
    pendingCover = null;
  }
  invalidatePreloadedLyric();
};

export const scheduleNextTrackPreload = (): void => {
  const settings = useSettingsStore();
  if (!settings.system.player.preloadNextTrack) {
    invalidateNextTrackPreload();
    return;
  }

  const status = useStatusStore();
  const currentTrack = status.currentTrack;
  if (!currentTrack || useMediaStore().track?.id !== currentTrack.id) {
    invalidateNextTrackPreload();
    return;
  }

  const candidate = getNextTrackCandidate({
    playIndex: status.playIndex,
    queue: queue.queue.value,
    fmMode: status.fmMode,
    fuckDjMode: settings.system.player.fuckDjMode,
    shuffleMode: status.shuffleMode,
    repeatMode: status.repeatMode,
  });
  if (!candidate) {
    invalidateNextTrackPreload();
    return;
  }

  preloadLyricForTrack(candidate.track);
  if (candidate.track.cover) void preloadCover(candidate.track.cover);
};

export const installNextTrackPreloadWatchers = (): void => {
  const settings = useSettingsStore();
  const status = useStatusStore();
  watch(
    () => [
      settings.system.player.preloadNextTrack,
      settings.system.player.fuckDjMode,
      status.currentTrack?.id,
      status.playIndex,
      status.fmMode,
      status.shuffleMode,
      status.repeatMode,
      queue.queue.value,
      settings.lyric.lyricSourcePreference,
      settings.lyric.lyricSourceOrder.join(","),
      settings.lyric.lyricFormatOrder.join(","),
      settings.lyric.smartPreferOnline,
      settings.lyric.preferPluginLyric,
      settings.system.lyric.enableOnlineTTMLLyric,
      settings.system.localLyric.enableLocalTTMLOverride,
      settings.system.localLyric.repoDir,
    ],
    scheduleNextTrackPreload,
    { flush: "post" },
  );
};
