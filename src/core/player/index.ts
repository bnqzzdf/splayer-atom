import type {
  IpcResponse,
  PlaybackContext,
  PlaybackQueueItem,
  PlaybackSessionSnapshot,
  Track,
} from "@shared/types/player";
import type { TagEditRequest, TagWriteOutcome } from "@shared/types/tagEditor";
import type { AlsaPlaybackMode } from "@shared/types/settings";
import { isSameLyricOffsetSource } from "@shared/types/lyrics";
import type { PersonalFmOptions } from "@/types/netease";
import { handleEvent } from "./events";
import type { RepeatMode, ShuffleMode } from "@/stores/status";
import { useMediaStore } from "@/stores/media";
import { useSettingsStore } from "@/stores/settings";
import { useStatusStore } from "@/stores/status";
import { usePluginsStore } from "@/stores/plugins";
import { useHistoryStore } from "@/stores/history";
import { useLibraryStore } from "@/stores/library";
import * as queue from "@/stores/queue";
import {
  isAlsaDirectOutput,
  isDirettaOutput,
  isSampleProcessingUnavailableSelected,
} from "./directMode";
import * as playback from "@/services/playback";
import * as lyricLoader from "@/services/lyric/loader";
import * as autoClose from "@/services/autoClose";
import {
  installNextTrackPreloadWatchers,
  scheduleNextTrackPreload,
} from "@/services/nextTrackPreloader";
import { handleError } from "@/utils/errors";
import { toast } from "@/composables/useToast";
import i18n from "@/i18n";
import { coreCommand } from "@/core/controlClient";
import {
  subscribeCoreControlEvent,
  subscribeCorePlayerProjection,
} from "@/core/controlEventClient";
import { sessionClient } from "@/core/sessionClient";
import { playerClient } from "@/core/playerClient";
import { libraryClient } from "@/core/libraryClient";
import { nowPlayingClient } from "@/core/nowPlayingClient";

const toQueueItems = (items: readonly Track[], context?: PlaybackContext): PlaybackQueueItem[] =>
  items.map((track) => (context ? { track, context } : { track }));

const applySessionResult = (
  result: IpcResponse<PlaybackSessionSnapshot>,
): PlaybackSessionSnapshot | null => {
  if (!result.success || !result.data) return null;
  queue.applySession(result.data);
  const status = useStatusStore();
  status.playIndex = result.data.index;
  status.repeatMode = result.data.repeat;
  status.shuffleMode = result.data.shuffle;
  status.fmMode = result.data.mode === "personalFm";
  autoClose.applySnapshot(result.data.autoClose);
  return result.data;
};

export const reloadCurrentTrack = async (forcePlay?: boolean): Promise<boolean> => {
  const status = useStatusStore();
  if (!status.currentTrack) return false;
  status.trackLoading = true;
  const result = await sessionClient.reloadSessionCurrent(forcePlay);
  if (!result.success || result.data !== true) {
    status.trackLoading = false;
    if (!result.success) handleError(result.error ?? "UNKNOWN");
    return false;
  }
  return true;
};

export const play = async (): Promise<void> => {
  const status = useStatusStore();
  const prev = status.state;
  status.state = "playing";
  playback.setPlaying(true);
  const result = await coreCommand("/play");
  if (!result.success) {
    status.state = prev;
    playback.setPlaying(false);
    handleError(result.error ?? "UNKNOWN");
  }
};

export const togglePlay = (): void => {
  const status = useStatusStore();
  if (status.isPlaying) {
    pause();
  } else {
    play();
  }
};

export const pause = async (): Promise<void> => {
  const status = useStatusStore();
  const prev = status.state;
  status.state = "paused";
  playback.setPlaying(false);
  const result = await coreCommand("/pause");
  if (!result.success) {
    status.state = prev;
    playback.setPlaying(true);
  }
};

export const stop = async (): Promise<void> => {
  const status = useStatusStore();
  status.trackLoading = false;
  const result = await coreCommand("/stop");
  if (result.success) {
    status.state = "stopped";
    status.position = 0;
    playback.reset();
  }
};

let seekTarget: number | null = null;

export const hasReachedSeekTarget = (position: number): boolean => {
  if (seekTarget === null) return true;
  if (Math.abs(position - seekTarget) < 1000) {
    seekTarget = null;
    playback.setSeeking(false);
    return true;
  }
  return false;
};

export const isSeeking = (): boolean => seekTarget !== null;

export const seek = async (posMs: number): Promise<void> => {
  const status = useStatusStore();
  if (status.trackLoading) return;
  playback.setSeeking(true);
  status.position = posMs;
  playback.setCurrentTime(posMs);

  seekTarget = posMs;

  const result = await coreCommand("/seek", { positionMs: posMs });
  if (result.success) {
    status.position = posMs;
    playback.setCurrentTime(posMs);
    return;
  }

  seekTarget = null;
  playback.setSeeking(false);
  handleError(result.error ?? "UNKNOWN");
};

export const setVolume = async (vol: number): Promise<void> => {
  if (isSampleProcessingUnavailableSelected()) return;
  const result = await playerClient.setVolume(vol);
  if (result.success) {
    useStatusStore().volume = vol;
  }
};

export const setSpeed = async (v: number): Promise<void> => {
  if (isSampleProcessingUnavailableSelected()) return;
  const safe = Number.isFinite(v) ? Math.max(0.5, Math.min(2.0, v)) : 1.0;
  const result = await playerClient.setSpeed(safe);
  if (result.success) {
    useStatusStore().speed = safe;
    playback.setSpeed(safe);
  }
};

export const setPitch = async (n: number): Promise<void> => {
  if (isSampleProcessingUnavailableSelected()) return;
  const safe = Number.isFinite(n) ? Math.max(-12, Math.min(12, Math.round(n))) : 0;
  const result = await playerClient.setPitch(safe);
  if (result.success) useStatusStore().pitch = safe;
};

export const setPitchSync = async (on: boolean): Promise<void> => {
  if (isSampleProcessingUnavailableSelected()) return;
  const result = await playerClient.setPitchSync(on);
  if (result.success) useStatusStore().pitchSync = on;
};

export const refreshDevices = async (): Promise<void> => {
  const result = await playerClient.getOutputSnapshot();
  if (!result.success || !result.data) return;
  const status = useStatusStore();
  status.outputDevices = result.data.data;
  status.selectedOutputDevice = result.data.selected;
  status.outputDevicesReady = true;
  const settings = useSettingsStore();
  await settings.syncSystem();
  settings.player.outputDevice = result.data.selected;
  settings.system.player.alsaPlaybackMode = result.data.alsaPlaybackMode;
};

export const switchAlsaPlaybackMode = async (mode: AlsaPlaybackMode): Promise<void> => {
  const settings = useSettingsStore();
  if (settings.system.player.alsaPlaybackMode === mode) return;
  const result = await playerClient.setAlsaPlaybackMode(mode);
  if (!result.success) {
    if (result.error) handleError(result.error);
    return;
  }
  settings.system.player.alsaPlaybackMode = mode;
};

export const switchDevice = async (deviceId: string | null): Promise<void> => {
  const track = useMediaStore().track;
  const settings = useSettingsStore();
  const preparingDirect =
    (isDirettaOutput(deviceId) ||
      isAlsaDirectOutput(deviceId, settings.system.player.alsaPlaybackMode)) &&
    track !== null &&
    track.source !== "local";
  const preparingToast = preparingDirect
    ? toast.loading(i18n.global.t("directMode.preparingSource"), { duration: 0 })
    : null;
  try {
    const result = await playerClient.setOutputDevice(deviceId);
    if (!result.success) {
      if (result.error) handleError(result.error);
      return;
    }
    settings.system.player.outputDevice = deviceId;
    settings.player.outputDevice = deviceId;
    const status = useStatusStore();
    status.selectedOutputDevice = deviceId;
    status.outputDevicesReady = true;
  } finally {
    preparingToast?.close();
  }
};

export const playFrom = async (
  items: readonly Track[],
  startIndex = 0,
  context?: PlaybackContext,
): Promise<void> => {
  if (items.length === 0) return;
  const status = useStatusStore();
  const media = useMediaStore();
  status.heartMode = false;
  status.fmMode = false;
  const idx = Math.max(0, Math.min(startIndex, items.length - 1));
  const isSameTrack = media.track?.id === items[idx]?.id;
  const session = applySessionResult(
    await sessionClient.replaceSessionQueue(
      toQueueItems(items, context),
      idx,
      !isSameTrack,
      !isSameTrack,
    ),
  );
  if (!session) return;
  if (isSameTrack && !status.isPlaying) await play();
};

export interface PlayWorkOptions {
  workId?: string;
  workTitle?: string;
  startIndex?: number;
  action?: "replace" | "play-next" | "append";
  autoPlay?: boolean;
  context?: PlaybackContext;
}

export const playWork = async (
  tracks: readonly Track[],
  options: PlayWorkOptions = {},
): Promise<void> => {
  if (tracks.length === 0) return;
  const action = options.action ?? "replace";
  const autoPlay = options.autoPlay ?? true;
  const startIndex = Math.max(0, Math.min(options.startIndex ?? 0, tracks.length - 1));
  if (action === "replace") {
    const status = useStatusStore();
    status.heartMode = false;
    status.fmMode = false;
  }
  const result = await sessionClient.playWork({
    tracks: [...tracks],
    workId: options.workId,
    workTitle: options.workTitle,
    startIndex,
    action,
    autoPlay,
    context: options.context,
  });
  if (!applySessionResult(result) && !result.success && result.error) {
    handleError(result.error);
  }
};

const resumeAfterTagWrite = async (resumeMs: number, wasPlaying: boolean): Promise<void> => {
  const reloaded = await sessionClient.reloadSessionCurrent(false);
  if (!reloaded.success || reloaded.data !== true) return;
  if (resumeMs > 0) await seek(resumeMs);
  if (wasPlaying) await play();
};

export const saveTrackTags = async (edits: TagEditRequest[]): Promise<TagWriteOutcome[] | null> => {
  if (edits.length === 0) return [];
  const media = useMediaStore();
  const status = useStatusStore();
  const current = media.track;
  const currentPath = current?.source === "local" ? current.path : undefined;
  const touchesCurrent = !!currentPath && edits.some((edit) => edit.path === currentPath);

  let resumeMs = 0;
  let wasPlaying = false;
  if (touchesCurrent) {
    resumeMs = Math.round(playback.getCurrentTime());
    wasPlaying = status.isPlaying;
    await coreCommand("/stop");
  }

  const result = await libraryClient.writeTags(edits);
  if (!result.success || !result.data) {
    if (result.error) handleError(result.error);
    if (touchesCurrent && current) await resumeAfterTagWrite(resumeMs, wasPlaying);
    return null;
  }

  const updated = result.data
    .filter((outcome) => outcome.success && outcome.track)
    .map((outcome) => outcome.track!);
  if (updated.length > 0) {
    useLibraryStore().applyTrackUpdates(updated);
    applySessionResult(await sessionClient.updateSessionQueueTracks(updated));
  }

  if (touchesCurrent && current) {
    await resumeAfterTagWrite(resumeMs, wasPlaying);
  }
  return result.data;
};

export const playHeartMode = async (tracks: readonly Track[]): Promise<void> => {
  if (tracks.length === 0) return;
  const status = useStatusStore();
  applySessionResult(await sessionClient.replaceSessionQueue(toQueueItems(tracks), 0, true, true));
  if (status.shuffleMode !== "off") {
    applySessionResult(await sessionClient.setSessionShuffle("off"));
  }
  status.heartMode = true;
  status.fmMode = false;
};

export const exitHeartMode = (): void => {
  useStatusStore().heartMode = false;
};

export const playPersonalFm = async (options?: PersonalFmOptions): Promise<boolean> => {
  const status = useStatusStore();
  const session = applySessionResult(await sessionClient.startPersonalFm(options, true));
  if (!session?.current || session.mode !== "personalFm") return false;
  status.heartMode = false;
  return true;
};

export const dislikeFmTrack = async (): Promise<void> => {
  if (!useStatusStore().fmMode) return;
  const playedSec = Math.max(0, Math.round(playback.getCurrentTime() / 1000));
  applySessionResult(await sessionClient.dislikePersonalFm(playedSec));
};

export const nextTrack = async (): Promise<void> => {
  if (queue.queueLength.value === 0) return;
  applySessionResult(await sessionClient.nextSession(true));
};

export const playAtIndex = async (index: number): Promise<void> => {
  const status = useStatusStore();
  if (index < 0 || index >= queue.queueLength.value) return;
  if (index === status.playIndex) {
    if (!status.isPlaying && useMediaStore().track) play();
    return;
  }
  status.fmMode = false;
  applySessionResult(await sessionClient.selectSessionIndex(index, true, true));
};

export const prevTrack = async (): Promise<void> => {
  const status = useStatusStore();
  if (status.fmMode) return;
  if (queue.queueLength.value === 0) return;
  applySessionResult(await sessionClient.prevSession(true));
};

export const nextWork = async (): Promise<void> => {
  const status = useStatusStore();
  if (status.fmMode) return;
  if (queue.queueLength.value === 0) return;
  const result = await sessionClient.nextWork();
  if (!applySessionResult(result) && !result.success && result.error) {
    handleError(result.error);
  }
};

export const prevWork = async (): Promise<void> => {
  const status = useStatusStore();
  if (status.fmMode) return;
  if (queue.queueLength.value === 0) return;
  const result = await sessionClient.prevWork();
  if (!applySessionResult(result) && !result.success && result.error) {
    handleError(result.error);
  }
};

export const moveQueueItem = async (fromIndex: number, toIndex: number): Promise<void> => {
  const len = queue.queueLength.value;
  if (fromIndex < 0 || fromIndex >= len || toIndex < 0 || toIndex >= len || fromIndex === toIndex) {
    return;
  }
  const result = await sessionClient.moveSessionQueue(fromIndex, toIndex);
  if (!applySessionResult(result) && !result.success && result.error) {
    handleError(result.error);
  }
};

export const moveQueueGroup = async (groupId: string, toIndex: number): Promise<void> => {
  if (!groupId || queue.queueLength.value === 0) return;
  const result = await sessionClient.moveQueueGroup(groupId, toIndex);
  if (!applySessionResult(result) && !result.success && result.error) {
    handleError(result.error);
  }
};

export const removeQueueGroup = async (groupId: string): Promise<void> => {
  if (!groupId || queue.queueLength.value === 0) return;
  const result = await sessionClient.removeQueueGroup(groupId);
  const session = applySessionResult(result);
  if (!session) {
    if (!result.success && result.error) handleError(result.error);
    return;
  }
  if (session.queue.length === 0) {
    await onQueueEnded();
  }
};

const onQueueEnded = async (): Promise<void> => {
  const status = useStatusStore();
  status.trackLoading = false;
  playback.setPlaying(false);
  playback.reset();
  await coreCommand("/stop");
  status.state = "stopped";
  status.position = status.duration;
};

export const setRepeatMode = (mode: RepeatMode): void => {
  const status = useStatusStore();
  if (status.repeatMode === mode) return;
  void sessionClient.setSessionRepeat(mode).then((result) => {
    if (!applySessionResult(result)) return;
    toast.info(i18n.global.t(`player.repeatMode.${mode}`), { icon: false });
  });
};

export const cycleRepeatMode = (): void => {
  const status = useStatusStore();
  const cycle: RepeatMode[] = ["off", "list", "work", "one"];
  const nextIndex = (cycle.indexOf(status.repeatMode) + 1) % cycle.length;
  setRepeatMode(cycle[nextIndex]);
};

export const toggleShuffleMode = (): void => {
  const status = useStatusStore();
  setShuffleMode(status.shuffleMode === "on" ? "off" : "on");
};

export const setShuffleMode = (mode: ShuffleMode): void => {
  const status = useStatusStore();
  if (status.heartMode || status.shuffleMode === mode) return;
  void sessionClient.setSessionShuffle(mode).then((result) => {
    if (!applySessionResult(result)) return;
    toast.info(i18n.global.t(`player.shuffleMode.${mode}`), { icon: false });
  });
};

export const clearQueue = async (): Promise<void> => {
  const session = applySessionResult(await sessionClient.clearSessionQueue(true));
  if (!session) return;
  const status = useStatusStore();
  status.state = "stopped";
  status.position = 0;
  playback.reset();
};

export const removeFromQueue = async (index: number): Promise<void> => {
  const status = useStatusStore();
  if (index < 0 || index >= queue.queueLength.value) return;
  const isCurrentPlaying = index === status.playIndex;
  const session = applySessionResult(
    await sessionClient.removeSessionQueueIndex(index, isCurrentPlaying),
  );
  if (!session) return;
  if (session.queue.length === 0) {
    await onQueueEnded();
    return;
  }
};

export const insertToQueue = async (
  item: Track,
  afterIndex?: number,
  context?: PlaybackContext,
): Promise<number> => {
  const status = useStatusStore();
  const len = queue.queue.value.length;
  const raw = afterIndex ?? status.playIndex + 1;
  const existingIdx = queue.findTrackIndex(item.id);
  const entry = toQueueItems([item], context)[0];
  if (existingIdx !== -1) {
    if (!applySessionResult(await sessionClient.updateSessionQueueItem(existingIdx, entry))) {
      return existingIdx;
    }
    const safeAt = Math.max(0, Math.min(raw, len - 1));
    if (existingIdx === safeAt) return existingIdx;
    if (!applySessionResult(await sessionClient.moveSessionQueue(existingIdx, safeAt))) {
      return existingIdx;
    }
    return safeAt;
  }
  const safeAt = Math.max(0, Math.min(raw, len));
  if (!applySessionResult(await sessionClient.insertSessionQueue([entry], safeAt))) {
    return -1;
  }
  return safeAt;
};

export const insertManyToQueue = (
  items: readonly Track[],
  position: "next" | "end" = "next",
  context?: PlaybackContext,
): number => {
  if (items.length === 0) return 0;
  const status = useStatusStore();
  const seen = new Set(queue.queue.value.map((track) => track.id));
  const fresh: Track[] = [];
  for (const item of items) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    fresh.push(item);
  }
  if (fresh.length === 0) return 0;
  const insertAt = position === "end" ? queue.queue.value.length : status.playIndex + 1;
  void sessionClient
    .insertSessionQueue(toQueueItems(fresh, context), insertAt)
    .then((result) => applySessionResult(result))
    .catch((error) => console.error("[player] 批量插入权威队列失败:", error));
  return fresh.length;
};

export const playNow = async (item: Track, context?: PlaybackContext): Promise<void> => {
  const status = useStatusStore();
  const media = useMediaStore();
  if (media.track?.id === item.id && status.currentSource) {
    if (!status.isPlaying) play();
    return;
  }
  status.fmMode = false;
  const insertedIndex = await insertToQueue(item, undefined, context);
  if (insertedIndex < 0) return;
  applySessionResult(await sessionClient.selectSessionIndex(insertedIndex, true, true));
};
let initialized = false;

export const initPlayer = async (): Promise<void> => {
  if (initialized) return;
  initialized = true;
  console.log("[player] init");
  await useSettingsStore().syncSystem();
  void usePluginsStore()
    .load()
    .catch((error) => console.warn("[player] load plugins failed", error));
  const status = useStatusStore();
  const session = await queue.restoreQueue();
  if (session) {
    status.playIndex = session.index;
    status.repeatMode = session.repeat;
    status.shuffleMode = session.shuffle;
    status.fmMode = session.mode === "personalFm";
    autoClose.applySnapshot(session.autoClose);
  }

  subscribeCorePlayerProjection(handleEvent);
  subscribeCoreControlEvent("lyricOffset", ({ trackId, source, offsetMs }) => {
    const media = useMediaStore();
    if (media.track?.id !== trackId) return;
    if (!isSameLyricOffsetSource(media.activeLyric, source)) return;
    status.lyricOffsetMs = offsetMs;
    media.updateLyricIndex(playback.getCurrentTime() + offsetMs);
  });

  await refreshDevices();
  const media = useMediaStore();
  const current = status.currentTrack;
  if (current) {
    let loaded = null;
    try {
      loaded = await nowPlayingClient.getCurrentPlayback();
    } catch (error) {
      console.error("[player] getCurrentPlayback failed", error);
    }
    media.setTrack(loaded?.track ?? current, loaded?.detail ?? undefined);
    if (loaded?.workContext !== undefined) media.setWorkContext(loaded.workContext ?? null);
    media.setPlaybackContext(status.currentPlaybackContext);
    void lyricLoader.loadForTrack(loaded?.detail ?? null);
  }

  const currentStatus = await playerClient.getStatus();
  if (currentStatus.success && currentStatus.data) {
    status.output = currentStatus.data.output;
    status.state =
      current && currentStatus.data.state === "idle" ? "stopped" : currentStatus.data.state;
    status.position = currentStatus.data.position;
    status.duration = currentStatus.data.duration;
    status.volume = currentStatus.data.volume;
    status.speed = currentStatus.data.speed;
    playback.setCurrentTime(currentStatus.data.position, { force: true });
    playback.setDuration(currentStatus.data.duration);
    playback.setSpeed(currentStatus.data.speed);
    playback.setPlaying(currentStatus.data.state === "playing");
    if (
      current &&
      (currentStatus.data.state === "playing" || currentStatus.data.state === "paused")
    ) {
      void useHistoryStore().record(current);
    }
  }

  installNextTrackPreloadWatchers();
  scheduleNextTrackPreload();
};
