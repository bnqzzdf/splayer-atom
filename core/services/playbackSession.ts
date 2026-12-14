import type {
  AudioDevice,
  AudioQuality,
  MediaInfo,
  PlaybackAutoCloseSnapshot,
  PlaybackAutoCloseWaitMode,
  PlaybackContext,
  PlaybackQueueItem,
  PlaybackSessionMode,
  PlaybackSessionSnapshot,
  RepeatMode,
  ShuffleMode,
  Track,
  TrackDetail,
} from "@shared/types/player";
import { getPlayer } from "@main/services/engine";
import {
  loadPlaybackSession,
  refreshPersistedCueCoordinates,
  savePlaybackSession,
} from "@main/database/playbackSession";
import * as nowPlaying from "@main/services/nowPlaying";
import { loadPlayerSource } from "@main/services/playerLoad";
import {
  playbackSourceErrorCode,
  resolvePlaybackSource,
  type ResolvedPlaybackSource,
} from "@main/services/playbackSourceResolver";
import {
  isSkippablePlaybackError,
  nextPlaybackPreloadIndex,
  shouldRetryPlaybackSource,
} from "@main/services/playbackSourcePolicy";
import {
  consumeDirectPlaybackBoundary,
  consumeProcessedPlaybackBoundary,
  consumePlaybackPreload,
  consumeSqueezelitePlaybackBoundary,
  consumeUpnpPlaybackBoundary,
  invalidatePlaybackPreload,
  schedulePlaybackPreload,
  waitForPlaybackPreloadIdle,
} from "@main/services/playbackPreloader";
import {
  commitDirectPlaybackBoundary,
  commitProcessedPlaybackBoundary,
} from "@main/services/gapless";
import { discardDirectInput, materializeDirectInput } from "@main/atom/directInput";
import { parseSacdPlaybackSource, toNativeSacdPlaybackSource } from "@main/atom/sacdInput";
import {
  clearActiveCueRange,
  isActiveDirectCueSegment,
  toDisplayDurationMs,
  toDisplayPositionMs,
  toEnginePositionMs,
} from "@main/services/playerTimeline";
import { store } from "@main/store";
import { publishCoreControlEvent } from "@main/services/coreControlEvents";
import { playerLog } from "@main/utils/logger";
import { toMs } from "@main/utils/time";
import { ErrorCode } from "@shared/types/errors";
import { shouldSkipDjTrack } from "@shared/utils/djMode";
import {
  isDirectAlsaHardwareOutput,
  isSqueezeliteOutput,
  isUpnpOutput,
  selectInitialHeadlessOutput,
} from "@shared/utils/outputDevice";
import type { AlsaPlaybackMode } from "@shared/types/settings";
import {
  getAlsaPlaybackMode,
  isAlsaProcessedOutput,
  isLocalDirectOutput,
  parseAlsaPlaybackMode,
} from "@main/services/alsaPlaybackMode";
import {
  buildPlayerSignalPath,
  projectNativeEffectiveControls,
} from "@main/services/playerOutputStatus";
import type { PersonalFmOptions } from "@shared/types/personalFm";
import type { PlayerStatus } from "@shared/types/player";
import {
  getSelectedUpnpOutput,
  getUpnpOutputStatus,
  loadUpnpFile,
  pauseUpnpOutput,
  playUpnpOutput,
  prepareUpnpOutput,
  releaseUpnpOutput,
  scanUpnpDevices,
  seekUpnpOutput,
  selectUpnpOutput,
  setUpnpOutputObserver,
  stopUpnpOutput,
  type UpnpOutputObservation,
  type UpnpOutputStatus,
} from "@main/atom/upnp/output";
import {
  discardPreparedUpnpMedia,
  isUpnpDsdCueTrack,
  isUpnpIntegerLosslessCueTrack,
  prepareUpnpPlaybackMedia,
  upnpCueTrackNumber,
  type PreparedUpnpMedia,
} from "@main/atom/upnp/media";
import {
  discardPreparedSqueezeliteMedia,
  getSelectedSqueezeliteOutput,
  getSqueezeliteOutputStatus,
  loadSqueezeliteTrack,
  pauseSqueezeliteOutput,
  playSqueezeliteOutput,
  prepareSqueezeliteOutput,
  releaseSqueezeliteOutput,
  scanSqueezeliteDevices,
  seekSqueezeliteOutput,
  selectSqueezeliteOutput,
  setSqueezeliteOutputObserver,
  stopSqueezeliteOutput,
  type SqueezeliteOutputObservation,
  type SqueezeliteOutputStatus,
} from "@main/atom/squeezelite/output";
import {
  getSqueezeliteClient,
  shutdownSqueezeliteServer,
  syncSqueezeliteServerConfig,
} from "@main/atom/squeezelite/server";
import {
  assertSqueezeliteTrackSupported,
  type PreparedSqueezeliteStream,
} from "@main/atom/squeezelite/stream";
import * as neteaseScrobble from "@main/services/neteaseScrobble";
import * as listenbrainz from "@main/services/listenbrainz";
import { beginCorePlayStats, onCorePlayerState } from "@main/services/headlessPlayStats";
import {
  advancePersonalFmPool,
  alignPersonalFmPool,
  dislikePersonalFmCurrent,
  getPersonalFmOptions,
  resetPersonalFmPool,
  startPersonalFmPool,
} from "@main/services/personalFm";

let queue: PlaybackQueueItem[] = [];
let originalQueue: PlaybackQueueItem[] | null = null;
let index = -1;
let repeat: RepeatMode = "off";
let shuffle: ShuffleMode = "off";
let active = false;
let mode: PlaybackSessionMode = "queue";
let initialized = false;
let loadGeneration = 0;
let workGroupSeq = 0;
let cueBoundaryGeneration = -1;
let lastNativeDirectBoundaryGeneration: number | null = null;
let lastNativeProcessedBoundaryGeneration: number | null = null;
let sourceRecoveryAttempts = 0;
let autoClose: PlaybackAutoCloseSnapshot = {
  enabled: false,
  duration: 30,
  endTime: 0,
  waitSongEnd: false,
  waitMode: "none",
  pendingStopOnEnd: false,
};
let autoCloseTimer: NodeJS.Timeout | null = null;
let upnpEndedGeneration = -1;
let upnpLoadedGeneration = -1;
let upnpPlayingGeneration = -1;
let squeezeliteEndedGeneration = -1;
let squeezeliteLoadedGeneration = -1;
let squeezelitePlayingGeneration = -1;

const MAX_CONSECUTIVE_LOAD_FAILURES = 5;

const selectedOutputId = (): string | null => store.get("player.outputDevice") ?? null;

const isUpnpSelected = (): boolean => isUpnpOutput(selectedOutputId());

const isSqueezeliteSelected = (): boolean => isSqueezeliteOutput(selectedOutputId());

class CorePlaybackLoadError extends Error {
  constructor(
    public readonly code: ErrorCode,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "CorePlaybackLoadError";
  }
}

const publishPlaybackError = (code: ErrorCode): void => {
  const event = { type: "error" as const, data: { error: code } };
  publishCoreControlEvent(event);
};

const assertCoreDirettaPrivilege = (deviceId: string | null | undefined): void => {
  if (
    process.platform === "linux" &&
    deviceId?.startsWith("diretta:") === true &&
    typeof process.getuid === "function" &&
    process.getuid() !== 0
  ) {
    throw new Error("Diretta Core on Linux requires root privileges");
  }
};

const cloneQueue = (items: PlaybackQueueItem[]): PlaybackQueueItem[] =>
  items.map((item) => ({ ...item, track: { ...item.track } }));

const snapshot = (): PlaybackSessionSnapshot => ({
  active,
  mode,
  personalFmOptions: mode === "personalFm" ? getPersonalFmOptions() : undefined,
  queue: cloneQueue(queue),
  originalQueue: originalQueue ? cloneQueue(originalQueue) : null,
  index,
  current: index >= 0 && index < queue.length ? { ...queue[index].track } : null,
  repeat,
  shuffle,
  autoClose: { ...autoClose },
});

const publish = (): void => {
  const data = snapshot();
  savePlaybackSession(data);
  publishCoreControlEvent({ type: "session", data });
};

const clearAutoCloseTimer = (): void => {
  if (autoCloseTimer !== null) clearTimeout(autoCloseTimer);
  autoCloseTimer = null;
};

export const resolveAutoCloseWaitMode = (
  waitSongEnd: boolean,
  waitMode?: PlaybackAutoCloseWaitMode,
): PlaybackAutoCloseWaitMode => {
  if (waitMode === "none" || waitMode === "track" || waitMode === "work") return waitMode;
  return waitSongEnd ? "track" : "none";
};

export const shouldAutoCloseStopAtTrackEnd = (
  state: Pick<PlaybackAutoCloseSnapshot, "pendingStopOnEnd" | "waitMode" | "waitSongEnd">,
  items: readonly PlaybackQueueItem[],
  currentIndex: number,
): boolean => {
  if (!state.pendingStopOnEnd) return false;
  const effectiveWaitMode = resolveAutoCloseWaitMode(state.waitSongEnd, state.waitMode);
  if (effectiveWaitMode === "work") {
    const block = nowPlaying.findQueueWorkBlockRange(items, currentIndex);
    return !block || currentIndex >= block.end;
  }
  return true;
};

export const shouldBlockPreloadForAutoClose = (
  state: Pick<PlaybackAutoCloseSnapshot, "enabled" | "waitMode" | "waitSongEnd">,
  items: readonly PlaybackQueueItem[],
  currentIndex: number,
): boolean => {
  if (!state.enabled) return false;
  const effectiveWaitMode = resolveAutoCloseWaitMode(state.waitSongEnd, state.waitMode);
  if (effectiveWaitMode === "track") return true;
  if (effectiveWaitMode === "work") {
    const block = nowPlaying.findQueueWorkBlockRange(items, currentIndex);
    return !block || currentIndex >= block.end;
  }
  return false;
};

export const resolveNaturalEndTargetIndex = (
  items: readonly PlaybackQueueItem[],
  currentIndex: number,
  repeatMode: RepeatMode,
): number | null => {
  if (currentIndex < 0 || currentIndex >= items.length) return null;
  if (repeatMode === "one") return currentIndex;
  if (repeatMode === "work") {
    const block = nowPlaying.findQueueWorkBlockRange(items, currentIndex);
    if (!block) return currentIndex;
    return currentIndex < block.end ? currentIndex + 1 : block.start;
  }
  return null;
};

export const resolvePreloadTargetIndex = (
  items: readonly PlaybackQueueItem[],
  currentIndex: number,
  repeatMode: RepeatMode,
  shuffleMode: ShuffleMode,
  shouldSkip: (candidateIndex: number) => boolean = () => false,
  upnpRepeatsEligible = false,
): number | null => {
  if (currentIndex < 0 || currentIndex >= items.length) return null;
  if (repeatMode === "work") {
    const block = nowPlaying.findQueueWorkBlockRange(items, currentIndex) ?? {
      start: currentIndex,
      end: currentIndex,
      key: null,
      items: [items[currentIndex]],
    };
    const blockLength = block.end - block.start + 1;
    if (blockLength <= 1) {
      return upnpRepeatsEligible && !shouldSkip(currentIndex) ? currentIndex : null;
    }
    let candidate = currentIndex;
    for (let checked = 0; checked < blockLength - 1; checked++) {
      candidate = candidate + 1 > block.end ? block.start : candidate + 1;
      if (!shouldSkip(candidate)) return candidate;
    }
    return null;
  }
  const upnpRepeatsCurrent =
    upnpRepeatsEligible &&
    (repeatMode === "one" || (repeatMode === "list" && items.length === 1)) &&
    !shouldSkip(currentIndex);
  if (upnpRepeatsCurrent) return currentIndex;
  return nextPlaybackPreloadIndex(currentIndex, items.length, repeatMode, shuffleMode, shouldSkip);
};

const resetAutoClose = (): void => {
  clearAutoCloseTimer();
  autoClose = {
    enabled: false,
    duration: autoClose.duration,
    endTime: 0,
    waitSongEnd: false,
    waitMode: "none",
    pendingStopOnEnd: false,
  };
};

const onAutoCloseDeadline = (): void => {
  autoCloseTimer = null;
  if (!autoClose.enabled) return;
  const effectiveWaitMode = resolveAutoCloseWaitMode(autoClose.waitSongEnd, autoClose.waitMode);
  if (effectiveWaitMode === "track" || effectiveWaitMode === "work") {
    autoClose.pendingStopOnEnd = true;
    publish();
    scheduleNextPlaybackPreload();
    return;
  }
  if (isUpnpSelected()) {
    void pauseUpnpOutput().catch((error) =>
      playerLog.warn(`[upnp] auto-close pause failed: ${String(error)}`),
    );
  } else if (isSqueezeliteSelected()) {
    void pauseSqueezeliteOutput().catch((error) =>
      playerLog.warn(`[squeezelite] auto-close pause failed: ${String(error)}`),
    );
  } else {
    getPlayer().pause();
  }
  resetAutoClose();
  publish();
  scheduleNextPlaybackPreload();
};

const scheduleAutoCloseDeadline = (): void => {
  clearAutoCloseTimer();
  if (!autoClose.enabled) return;
  const delay = Math.max(0, autoClose.endTime - Date.now());
  autoCloseTimer = setTimeout(onAutoCloseDeadline, delay);
};

const logicalDsdQuality = (quality: AudioQuality | undefined): AudioQuality | undefined => {
  if (!quality || quality.bitsPerSample !== 1 || quality.sampleRate < 2_822_400) return undefined;
  return /(?:sacd|dsd|dsf|dff|dst)/i.test(quality.codec) ? quality : undefined;
};

const projectLogicalDsdPlaybackMetadata = (
  track: Track,
  detail?: TrackDetail,
  mediaInfo?: MediaInfo,
): { detail?: TrackDetail; mediaInfo?: MediaInfo } => {
  const quality = logicalDsdQuality(track.quality);
  if (!quality) return { detail, mediaInfo };
  return {
    detail: detail ? { ...detail, quality } : detail,
    mediaInfo: mediaInfo ? { ...mediaInfo, quality } : mediaInfo,
  };
};

const publishTrackLoaded = (
  item: PlaybackQueueItem,
  source: string,
  autoPlay: boolean,
  detail?: TrackDetail,
  mediaInfo?: MediaInfo,
): void => {
  const projected = projectLogicalDsdPlaybackMetadata(item.track, detail, mediaInfo);
  const event = {
    type: "trackLoaded" as const,
    data: {
      track: { ...item.track },
      context: item.context,
      source,
      autoPlay,
      detail: projected.detail,
      mediaInfo: projected.mediaInfo,
    },
  };
  publishCoreControlEvent(event);
};

const enrichLocalTrackFromMediaInfo = (track: Track, mediaInfo?: MediaInfo): Track => {
  if (track.source !== "local" || !mediaInfo) return track;
  const fileName = track.path?.split(/[/\\]/).pop() ?? "";
  const derivedTitle = fileName.replace(/\.[^.]+$/, "");
  return {
    ...track,
    title:
      !track.title || track.title === derivedTitle ? mediaInfo.title || track.title : track.title,
    artists: track.artists.length > 0 ? track.artists : (mediaInfo.artists ?? []),
    album: track.album ?? mediaInfo.album,
    duration: track.duration || mediaInfo.duration,
    cover: track.cover ?? mediaInfo.cover,
    quality: track.quality ?? mediaInfo.quality,
  };
};

const buildUpnpOutputStatus = (deviceId: string | null) => {
  const current = nowPlaying.snapshot();
  const signalPath = buildPlayerSignalPath({
    deviceId,
    path: null,
    track: current.track,
    detail: current.detail,
  });
  return {
    deviceId,
    path: null,
    sampleProcessingAvailable: false,
    ...(signalPath ? { signalPath } : {}),
  };
};

const publishUpnpObservedStatus = (remote: UpnpOutputStatus = getUpnpOutputStatus()): void => {
  const playing = remote.state === "playing";
  onCorePlayerState(remote.state);
  nowPlaying.onPlayStateChange(remote.state);
  nowPlaying.onPosition(remote.position, playing);
  neteaseScrobble.onState(playing);
  neteaseScrobble.onPosition(remote.position);
  listenbrainz.onState(playing);
  publishCoreControlEvent({
    type: "status",
    data: {
      state: remote.state,
      position: remote.position,
      duration: remote.duration,
      volume: 1,
      speed: 1,
      isFinished: remote.isFinished,
      output: buildUpnpOutputStatus(getSelectedOutputDevice()),
    },
  });
  publishCoreControlEvent({
    type: "position",
    data: { position: remote.position, duration: remote.duration },
  });
};

const handleUpnpNaturalEnd = (): void => {
  if (!ownsPlayback()) return;
  if (shouldAutoCloseStopAtTrackEnd(autoClose, queue, index)) {
    stopCurrentOutputBestEffort();
    resetAutoClose();
    publish();
    scheduleNextPlaybackPreload();
    return;
  }
  const repeatTarget =
    mode !== "personalFm" ? resolveNaturalEndTargetIndex(queue, index, repeat) : null;
  const advance =
    repeatTarget !== null ? selectIndex(repeatTarget, true, true).then(() => true) : next();
  void advance.catch((error) => playerLog.error("[session] UPnP automatic next failed", error));
};

const handleUpnpObservation = (observation: UpnpOutputObservation): void => {
  if (!isUpnpSelected() || getSelectedUpnpOutput() !== selectedOutputId()) return;
  const remote = observation.status;
  if (observation.boundary !== undefined) {
    if (upnpLoadedGeneration !== loadGeneration || !ownsPlayback()) return;
    const prepared = consumeUpnpPlaybackBoundary(observation.boundary, queue);
    if (!prepared) {
      handleUpnpNaturalEnd();
      return;
    }
    upnpLoadedGeneration = ++loadGeneration;
    const { item, source, media } = prepared;
    const duration = Math.max(media.durationMs, remote.duration);
    cacheUpnpMedia(source, media);
    const mediaInfo = beginUpnpTrack(item, media, duration, remote.state === "playing");
    const track = mediaInfo.quality ? { ...item.track, quality: mediaInfo.quality } : item.track;
    const detail = mediaInfo.quality
      ? { quality: mediaInfo.quality, externalLyrics: [] }
      : undefined;
    commitGaplessSessionProjection(
      prepared.queueIndex,
      { ...item, track },
      source.source,
      duration,
      detail,
      mediaInfo,
      remote,
    );
  }
  publishUpnpObservedStatus(remote);
  if (
    remote.state === "playing" &&
    observation.generation !== upnpPlayingGeneration &&
    upnpLoadedGeneration === loadGeneration
  ) {
    upnpPlayingGeneration = observation.generation;
    scheduleNextPlaybackPreload();
  }
  if (
    remote.isFinished &&
    observation.generation !== upnpEndedGeneration &&
    upnpLoadedGeneration === loadGeneration
  ) {
    upnpEndedGeneration = observation.generation;
    handleUpnpNaturalEnd();
  }
};

const stopCurrentOutputBestEffort = (): void => {
  if (isUpnpSelected()) {
    void stopUpnpOutput().catch((error) => playerLog.warn(`[upnp] stop failed: ${String(error)}`));
    return;
  }
  if (isSqueezeliteSelected()) {
    void stopSqueezeliteOutput().catch((error) =>
      playerLog.warn(`[squeezelite] stop failed: ${String(error)}`),
    );
    return;
  }
  getPlayer().stop();
};

const assertUpnpResolvedTrackSupported = (
  item: PlaybackQueueItem,
  resolved: ResolvedPlaybackSource,
): void => {
  const track = item.track;
  if (track.quality?.channels && track.quality.channels !== 2) {
    throw new CorePlaybackLoadError(
      ErrorCode.UNKNOWN,
      "UPnP output currently supports stereo only",
    );
  }
  if (track.cuePath && upnpCueTrackNumber(item) === null) {
    throw new CorePlaybackLoadError(ErrorCode.UNKNOWN, "UPnP CUE track number is unavailable");
  }
  if (track.cuePath && !isUpnpDsdCueTrack(item) && !isUpnpIntegerLosslessCueTrack(item)) {
    throw new CorePlaybackLoadError(
      ErrorCode.UNKNOWN,
      "UPnP CUE requires integer lossless PCM or native DSD source",
    );
  }
  const sourceLooksSacd = /\.iso(?:$|\|Track\d+\|)/i.test(resolved.source);
  if (sourceLooksSacd && parseSacdPlaybackSource(resolved.source, item.track.track) === null) {
    throw new CorePlaybackLoadError(ErrorCode.UNKNOWN, "UPnP SACD track identity is unavailable");
  }
};

const cacheUpnpMedia = (resolved: ResolvedPlaybackSource, media: PreparedUpnpMedia): void => {
  if (media.deleteOnRelease && /^https?:\/\//i.test(resolved.source) && resolved.cacheAfterLoad) {
    void resolved
      .cacheAfterLoad(media.filePath)
      .catch((error) => playerLog.warn(`[upnp] source cache failed: ${String(error)}`));
  }
};

const beginUpnpTrack = (
  item: PlaybackQueueItem,
  media: PreparedUpnpMedia,
  duration: number,
  playing: boolean,
  preserveListenBrainzSession = false,
): MediaInfo => {
  const track = item.track;
  neteaseScrobble.onTrackLoaded(track, item.context, duration, playing);
  if (!preserveListenBrainzSession) listenbrainz.onTrackLoaded(track, duration, playing);
  beginCorePlayStats({ ...track, duration, quality: media.quality }, playing);
  return {
    title: track.title,
    artists: track.artists,
    album: track.album,
    duration,
    cover: track.cover,
    quality: media.quality,
  };
};

const loadUpnpResolvedTrack = async (
  item: PlaybackQueueItem,
  resolved: ResolvedPlaybackSource,
  preparedMedia: PreparedUpnpMedia | undefined,
  preserveListenBrainzSession: boolean,
  expectedGeneration: number,
): Promise<MediaInfo | null> => {
  const track = item.track;
  try {
    assertUpnpResolvedTrackSupported(item, resolved);
  } catch (error) {
    await discardPreparedUpnpMedia(preparedMedia ?? null);
    throw error;
  }
  const media = preparedMedia ?? (await prepareUpnpPlaybackMedia(item, resolved));
  if (expectedGeneration !== loadGeneration) {
    await discardPreparedUpnpMedia(media);
    return null;
  }
  cacheUpnpMedia(resolved, media);
  try {
    await loadUpnpFile({
      filePath: media.filePath,
      title: track.title || media.filePath.split(/[/\\]/).pop() || media.filePath,
      durationMs: media.durationMs,
      mime: media.mime,
      autoPlay: false,
      deleteOnRelease: media.deleteOnRelease,
    });
  } catch (error) {
    await discardPreparedUpnpMedia(media);
    throw error;
  }
  const observed = getUpnpOutputStatus();
  const duration = Math.max(media.durationMs || 0, observed.duration || 0);
  return beginUpnpTrack(item, media, duration, false, preserveListenBrainzSession);
};

const scheduleNextPlaybackPreload = (): void => {
  const waitAutoClose = autoClose.enabled && autoClose.waitSongEnd;
  if (!active || (waitAutoClose && shouldBlockPreloadForAutoClose(autoClose, queue, index))) {
    invalidatePlaybackPreload();
    return;
  }
  const upnp = isUpnpSelected();
  if (upnp) {
    const { state } = getUpnpOutputStatus();
    if (state !== "playing" && state !== "paused") return;
  }
  const squeezelite = isSqueezeliteSelected();
  if (squeezelite) {
    const { state } = getSqueezeliteOutputStatus();
    if (state !== "playing" && state !== "paused") return;
  }
  const effectiveRepeat = mode === "personalFm" ? "list" : repeat;
  const shouldSkip = (candidate: number): boolean =>
    store.get("player.fuckDjMode") === true && shouldSkipDjTrack(queue[candidate].track);
  const targetIndex = resolvePreloadTargetIndex(
    queue,
    index,
    effectiveRepeat,
    shuffle,
    shouldSkip,
    (upnp || squeezelite) && mode === "queue",
  );
  if (targetIndex === null) {
    invalidatePlaybackPreload();
    return;
  }
  schedulePlaybackPreload(targetIndex, queue[targetIndex]);
};

const buildSqueezeliteOutputStatus = (deviceId: string | null) => {
  const current = nowPlaying.snapshot();
  const remote = getSqueezeliteOutputStatus();
  const signalPath = buildPlayerSignalPath({
    deviceId,
    path: remote.outputPath,
    track: current.track,
    detail: current.detail,
  });
  return {
    deviceId,
    path: remote.outputPath,
    sampleProcessingAvailable: false,
    ...(signalPath ? { signalPath } : {}),
  };
};

const publishSqueezeliteObservedStatus = (
  remote: SqueezeliteOutputStatus = getSqueezeliteOutputStatus(),
): void => {
  const playing = remote.state === "playing";
  onCorePlayerState(remote.state);
  nowPlaying.onPlayStateChange(remote.state);
  nowPlaying.onPosition(remote.position, playing);
  neteaseScrobble.onState(playing);
  neteaseScrobble.onPosition(remote.position);
  listenbrainz.onState(playing);
  publishCoreControlEvent({
    type: "status",
    data: {
      state: remote.state,
      position: remote.position,
      duration: remote.duration,
      volume: 1,
      speed: 1,
      isFinished: remote.isFinished,
      output: buildSqueezeliteOutputStatus(getSelectedOutputDevice()),
    },
  });
  publishCoreControlEvent({
    type: "position",
    data: { position: remote.position, duration: remote.duration },
  });
};

const handleSqueezeliteNaturalEnd = (): void => {
  if (!ownsPlayback()) return;
  if (shouldAutoCloseStopAtTrackEnd(autoClose, queue, index)) {
    stopCurrentOutputBestEffort();
    resetAutoClose();
    publish();
    scheduleNextPlaybackPreload();
    return;
  }
  const repeatTarget =
    mode !== "personalFm" ? resolveNaturalEndTargetIndex(queue, index, repeat) : null;
  const advance =
    repeatTarget !== null ? selectIndex(repeatTarget, true, true).then(() => true) : next();
  void advance.catch((error) => playerLog.error("[session] Squeezelite automatic next failed", error));
};

const cacheSqueezeliteMedia = (
  resolved: ResolvedPlaybackSource,
  materializedPath?: string,
): void => {
  if (!/^https?:\/\//i.test(resolved.source) || !resolved.cacheAfterLoad) return;
  void resolved
    .cacheAfterLoad(materializedPath)
    .catch((error) => playerLog.warn(`[squeezelite] source cache failed: ${String(error)}`));
};

const beginSqueezeliteTrack = (
  item: PlaybackQueueItem,
  quality: AudioQuality | undefined,
  duration: number,
  playing: boolean,
  preserveListenBrainzSession = false,
): MediaInfo => {
  const track = item.track;
  neteaseScrobble.onTrackLoaded(track, item.context, duration, playing);
  if (!preserveListenBrainzSession) listenbrainz.onTrackLoaded(track, duration, playing);
  beginCorePlayStats({ ...track, duration, quality: quality ?? track.quality }, playing);
  return {
    title: track.title,
    artists: track.artists,
    album: track.album,
    duration,
    cover: track.cover,
    quality: quality ?? track.quality,
  };
};

const handleSqueezeliteObservation = (observation: SqueezeliteOutputObservation): void => {
  if (!isSqueezeliteSelected() || getSelectedSqueezeliteOutput() !== selectedOutputId()) return;
  const remote = observation.status;
  if (observation.boundary !== undefined) {
    if (squeezeliteLoadedGeneration !== loadGeneration || !ownsPlayback()) return;
    const prepared = consumeSqueezelitePlaybackBoundary(observation.boundary, queue);
    if (!prepared) {
      handleSqueezeliteNaturalEnd();
      return;
    }
    squeezeliteLoadedGeneration = ++loadGeneration;
    const { item, source, stream } = prepared;
    const duration = Math.max(stream.durationMs, remote.duration);
    cacheSqueezeliteMedia(source, stream.materializedPath);
    const mediaInfo = beginSqueezeliteTrack(
      item,
      stream.quality,
      duration,
      remote.state === "playing",
    );
    const track = mediaInfo.quality ? { ...item.track, quality: mediaInfo.quality } : item.track;
    const detail = mediaInfo.quality
      ? { quality: mediaInfo.quality, externalLyrics: [] }
      : undefined;
    commitGaplessSessionProjection(
      prepared.queueIndex,
      { ...item, track },
      source.source,
      duration,
      detail,
      mediaInfo,
      remote,
    );
  }
  publishSqueezeliteObservedStatus(remote);
  if (
    remote.state === "playing" &&
    observation.generation !== squeezelitePlayingGeneration &&
    squeezeliteLoadedGeneration === loadGeneration
  ) {
    squeezelitePlayingGeneration = observation.generation;
    scheduleNextPlaybackPreload();
  }
  if (
    remote.isFinished &&
    observation.generation !== squeezeliteEndedGeneration &&
    squeezeliteLoadedGeneration === loadGeneration
  ) {
    squeezeliteEndedGeneration = observation.generation;
    handleSqueezeliteNaturalEnd();
  }
};

const classifySqueezeliteError = (error: unknown): ErrorCode => {
  const msg = error instanceof Error ? error.message : String(error);
  if (/离线|未连接|未选择 Squeezelite/i.test(msg)) return ErrorCode.DEVICE_NOT_FOUND;
  if (/不支持|stereo only|CUE requires|CUE track number|SACD track identity/i.test(msg)) {
    return ErrorCode.OUTPUT_FORMAT_UNSUPPORTED;
  }
  return ErrorCode.UNKNOWN;
};

const loadSqueezeliteResolvedTrack = async (
  item: PlaybackQueueItem,
  resolved: ResolvedPlaybackSource,
  preparedStream: PreparedSqueezeliteStream | undefined,
  preserveListenBrainzSession: boolean,
  expectedGeneration: number,
): Promise<MediaInfo | null> => {
  try {
    const clientId = selectedOutputId();
    const client = clientId ? getSqueezeliteClient(clientId) : null;
    if (!client) throw new Error(`Squeezelite 端点离线或未连接: ${clientId ?? ""}`);
    assertSqueezeliteTrackSupported(client, item, resolved);
  } catch (error) {
    await discardPreparedSqueezeliteMedia(preparedStream);
    const message = error instanceof Error ? error.message : String(error);
    throw new CorePlaybackLoadError(classifySqueezeliteError(error), message, { cause: error });
  }
  let loadedMeta: { durationMs: number; quality?: AudioQuality; materializedPath?: string };
  try {
    loadedMeta = await loadSqueezeliteTrack({
      item,
      resolved,
      preparedStream,
      autoPlay: false,
    });
  } catch (error) {
    await discardPreparedSqueezeliteMedia(preparedStream);
    const message = error instanceof Error ? error.message : String(error);
    throw new CorePlaybackLoadError(classifySqueezeliteError(error), message, { cause: error });
  }
  if (expectedGeneration !== loadGeneration) return null;
  cacheSqueezeliteMedia(resolved, loadedMeta.materializedPath ?? preparedStream?.materializedPath);
  const observed = getSqueezeliteOutputStatus();
  const duration = Math.max(loadedMeta.durationMs || 0, observed.duration || 0);
  return beginSqueezeliteTrack(
    item,
    loadedMeta.quality,
    duration,
    false,
    preserveListenBrainzSession,
  );
};

interface LoadIndexRuntimeOptions {
  sourceRecovery?: boolean;
  resolvedOverride?: ResolvedPlaybackSource;
  preserveListenBrainzSession?: boolean;
}

const loadIndex = async (
  targetIndex: number,
  autoPlay = true,
  runtime: LoadIndexRuntimeOptions = {},
): Promise<void> => {
  const sourceRecovery = runtime.sourceRecovery === true;
  if (targetIndex < 0 || targetIndex >= queue.length) throw new Error("queue index out of range");
  await waitForPlaybackPreloadIdle();
  if (!selectedOutputId()) {
    throw new CorePlaybackLoadError(
      ErrorCode.OUTPUT_DEVICE_REQUIRED,
      "Core output device must be selected before playback",
    );
  }
  if (!sourceRecovery) sourceRecoveryAttempts = 0;
  const generation = ++loadGeneration;
  const item = queue[targetIndex];
  const track = item.track;
  const preloaded = runtime.resolvedOverride ? null : consumePlaybackPreload(targetIndex, item);
  let resolved = runtime.resolvedOverride ?? preloaded?.source;
  if (!resolved) {
    try {
      resolved = await resolvePlaybackSource(track);
    } catch (error) {
      throw new CorePlaybackLoadError(
        playbackSourceErrorCode(error),
        `${track.source} source resolve failed`,
        { cause: error },
      );
    }
  }
  if (generation !== loadGeneration) return;

  playerLog.info(`[session] load ${track.source} track: ${track.title}`);
  if (isUpnpSelected()) {
    const mediaInfo = await loadUpnpResolvedTrack(
      item,
      resolved,
      preloaded?.upnpMedia,
      runtime.preserveListenBrainzSession === true,
      generation,
    );
    if (!mediaInfo || generation !== loadGeneration) return;
    if (mode === "personalFm") {
      queue = alignPersonalFmPool(targetIndex).map((fmTrack) => ({ track: fmTrack }));
      originalQueue = null;
      index = queue.length > 0 ? 0 : -1;
    } else {
      index = targetIndex;
    }
    active = index >= 0;
    if (mediaInfo.quality) item.track = { ...item.track, quality: mediaInfo.quality };
    const duration = Math.max(item.track.duration || 0, mediaInfo.duration);
    const detail = mediaInfo.quality ? { quality: mediaInfo.quality, externalLyrics: [] } : null;
    nowPlaying.update({ ...item.track, duration }, detail);
    publish();
    publishTrackLoaded(item, resolved.source, autoPlay, detail ?? undefined, mediaInfo);
    upnpLoadedGeneration = generation;
    if (autoPlay) await playUpnpOutput();
    else publishUpnpObservedStatus();
    scheduleNextPlaybackPreload();
    return;
  }

  if (isSqueezeliteSelected()) {
    const mediaInfo = await loadSqueezeliteResolvedTrack(
      item,
      resolved,
      preloaded?.squeezeliteMedia,
      runtime.preserveListenBrainzSession === true,
      generation,
    );
    if (!mediaInfo || generation !== loadGeneration) return;
    if (mode === "personalFm") {
      queue = alignPersonalFmPool(targetIndex).map((fmTrack) => ({ track: fmTrack }));
      originalQueue = null;
      index = queue.length > 0 ? 0 : -1;
    } else {
      index = targetIndex;
    }
    active = index >= 0;
    if (mediaInfo.quality) item.track = { ...item.track, quality: mediaInfo.quality };
    const duration = Math.max(item.track.duration || 0, mediaInfo.duration);
    const detail = mediaInfo.quality ? { quality: mediaInfo.quality, externalLyrics: [] } : null;
    nowPlaying.update({ ...item.track, duration }, detail);
    publish();
    publishTrackLoaded(item, resolved.source, autoPlay, detail ?? undefined, mediaInfo);
    squeezeliteLoadedGeneration = generation;
    if (autoPlay) await playSqueezeliteOutput();
    else publishSqueezeliteObservedStatus();
    scheduleNextPlaybackPreload();
    return;
  }

  const nativeSource =
    toNativeSacdPlaybackSource(resolved.source, track.track, track.duration) ?? resolved.source;

  let cacheStartedFromDirectInput = false;
  const cacheResolvedSource = (materializedSource?: string): void => {
    if (!resolved.cacheAfterLoad) return;
    if (materializedSource) cacheStartedFromDirectInput = true;
    void resolved
      .cacheAfterLoad(materializedSource)
      .catch((error) => playerLog.warn(`[session] source cache failed: ${String(error)}`));
  };
  const result = await loadPlayerSource(
    nativeSource,
    {
      autoPlay,
      meta: track,
      context: item.context,
    },
    {
      preserveListenBrainzSession: runtime.preserveListenBrainzSession,
      onDirectMaterialized: cacheResolvedSource,
    },
  );
  if (generation !== loadGeneration) return;
  if (!result.success || !result.data) {
    const code = Object.values(ErrorCode).includes(result.error as ErrorCode)
      ? (result.error as ErrorCode)
      : ErrorCode.UNKNOWN;
    throw new CorePlaybackLoadError(code, `${track.source} session load failed: ${code}`);
  }

  if (resolved.cacheAfterLoad && !cacheStartedFromDirectInput) cacheResolvedSource();
  if (track.source === "local") {
    item.track = enrichLocalTrackFromMediaInfo(track, result.data.mediaInfo);
  }

  if (mode === "personalFm") {
    queue = alignPersonalFmPool(targetIndex).map((fmTrack) => ({ track: fmTrack }));
    originalQueue = null;
    index = queue.length > 0 ? 0 : -1;
  } else {
    index = targetIndex;
  }
  active = index >= 0;
  const loadedTrack = item.track;
  const duration = Math.max(loadedTrack.duration || 0, result.data.mediaInfo.duration);
  nowPlaying.update({ ...loadedTrack, duration }, result.data.detail);
  nowPlaying.onPosition(0, autoPlay);
  nowPlaying.onPlayStateChange(autoPlay ? "playing" : "paused");
  publish();
  publishTrackLoaded(item, resolved.source, autoPlay, result.data.detail, result.data.mediaInfo);
  scheduleNextPlaybackPreload();
};

const loadIndexWithPolicy = async (targetIndex: number, autoPlay = true): Promise<boolean> => {
  if (targetIndex < 0 || targetIndex >= queue.length) return false;
  const maxAttempts = Math.max(1, Math.min(MAX_CONSECUTIVE_LOAD_FAILURES, queue.length));
  let candidateIndex = targetIndex;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    if (store.get("player.fuckDjMode") === true && shouldSkipDjTrack(queue[candidateIndex].track)) {
      playerLog.info(`[session] Fuck DJ Mode skipped: ${queue[candidateIndex].track.title}`);
      if (attempt + 1 >= maxAttempts) break;
      invalidatePlaybackPreload();
      if (repeat === "off" && candidateIndex + 1 >= queue.length) break;
      candidateIndex = candidateIndex + 1 >= queue.length ? 0 : candidateIndex + 1;
      continue;
    }
    try {
      await loadIndex(candidateIndex, autoPlay);
      return true;
    } catch (error) {
      const code = error instanceof CorePlaybackLoadError ? error.code : ErrorCode.UNKNOWN;
      publishPlaybackError(code);
      playerLog.warn(
        `[session] load failed index=${candidateIndex} code=${code} attempt=${attempt + 1}/${maxAttempts}`,
      );
      if (!isSkippablePlaybackError(code)) throw error;
      if (attempt + 1 >= maxAttempts) break;
      invalidatePlaybackPreload();
      if (repeat === "off" && candidateIndex + 1 >= queue.length) break;
      candidateIndex = candidateIndex + 1 >= queue.length ? 0 : candidateIndex + 1;
    }
  }

  ++loadGeneration;
  invalidatePlaybackPreload();
  stopCurrentOutputBestEffort();
  active = false;
  nowPlaying.onPlayStateChange("stopped");
  publish();
  return false;
};

export const syncSqueezeliteServerFromSettings = async (): Promise<void> => {
  const enabled = store.get("player.squeezeliteEnabled") === true;
  const port = store.get("player.squeezelitePort");
  if (!enabled && isSqueezeliteSelected()) {
    try {
      await stopSqueezeliteOutput();
    } catch (error) {
      playerLog.warn(`[squeezelite] stop on disable failed: ${String(error)}`);
    }
  }
  await syncSqueezeliteServerConfig(enabled, port);
};

export const initPlaybackSession = async (): Promise<void> => {
  if (initialized) return;
  initialized = true;
  setUpnpOutputObserver(handleUpnpObservation);
  setSqueezeliteOutputObserver(handleSqueezeliteObservation);
  await syncSqueezeliteServerFromSettings();
  const persisted = loadPlaybackSession();
  if (persisted) {
    queue = cloneQueue(persisted.queue);
    originalQueue = persisted.originalQueue ? cloneQueue(persisted.originalQueue) : null;
    index = persisted.index;
    repeat = persisted.repeat;
    shuffle = persisted.shuffle;
    mode = "queue";
    active = queue.length > 0;
  }
  const player = getPlayer();
  player.setAlsaPlaybackMode(store.get("player.alsaPlaybackMode"));
  player.setVolume(store.get("player.volume"));
  player.setNormalizationEnabled(store.get("player.loudnessNormalization"));
  player.setClippingProtectionEnabled(store.get("player.clippingProtection"));
  player.setEqualizerEnabled(store.get("player.equalizer.enabled"));
  player.setEqualizerBands(store.get("player.equalizer.bands"));
  player.setPreampGain(store.get("player.equalizer.preamp"));
  player.setFadeDuration(store.get("player.fadeEnabled") ? store.get("player.fadeDuration") : 0);
  const output = store.get("player.outputDevice");
  if (output) {
    try {
      if (isUpnpOutput(output)) {
        selectUpnpOutput(output);
      } else if (isSqueezeliteOutput(output)) {
        selectSqueezeliteOutput(output);
      } else {
        assertCoreDirettaPrivilege(output);
        await player.setOutputDevice(output);
      }
    } catch (error) {
      playerLog.warn(`[session] persisted output not activated: ${String(error)}`);
    }
  } else {
    const initialOutput = selectInitialHeadlessOutput(player.getOutputDevices());
    if (initialOutput) {
      try {
        await player.setOutputDevice(initialOutput);
        store.set("player.outputDevice", initialOutput);
        playerLog.info(`[session] selected sole ALSA hardware output: ${initialOutput}`);
      } catch (error) {
        playerLog.warn(`[session] initial ALSA output not activated: ${String(error)}`);
      }
    }
  }
};

export const shutdownPlaybackSession = async (): Promise<void> => {
  ++loadGeneration;
  invalidatePlaybackPreload();
  clearAutoCloseTimer();
  setUpnpOutputObserver(null);
  setSqueezeliteOutputObserver(null);
  if (getSelectedUpnpOutput()) {
    try {
      await stopUpnpOutput();
    } catch (error) {
      playerLog.warn(`[upnp] shutdown stop failed: ${String(error)}`);
    }
    await releaseUpnpOutput();
  }
  if (getSelectedSqueezeliteOutput()) {
    try {
      await stopSqueezeliteOutput();
    } catch (error) {
      playerLog.warn(`[squeezelite] shutdown stop failed: ${String(error)}`);
    }
    await releaseSqueezeliteOutput();
  }
  await shutdownSqueezeliteServer();
};

export const getPlaybackSession = (): PlaybackSessionSnapshot => snapshot();

export const refreshPlaybackPreload = (): void => scheduleNextPlaybackPreload();

export const migrateLegacyQueue = (
  items: PlaybackQueueItem[],
  legacyOriginalQueue: PlaybackQueueItem[] | null,
  legacyIndex: number,
  legacyRepeat: RepeatMode,
  legacyShuffle: ShuffleMode,
): PlaybackSessionSnapshot => {
  if (queue.length > 0) return snapshot();
  queue = refreshPersistedCueCoordinates(items);
  originalQueue =
    legacyShuffle === "on" && legacyOriginalQueue
      ? refreshPersistedCueCoordinates(legacyOriginalQueue)
      : null;
  index = queue.length === 0 ? -1 : Math.max(0, Math.min(legacyIndex, queue.length - 1));
  repeat = legacyRepeat;
  shuffle = legacyShuffle;
  mode = "queue";
  active = queue.length > 0;
  publish();
  return snapshot();
};

export const ownsPlayback = (): boolean => active && queue.length > 0;

const leavePersonalFmMode = (): void => {
  if (mode !== "personalFm") return;
  mode = "queue";
  resetPersonalFmPool();
};

const applyPersonalFmPool = (tracks: Track[]): boolean => {
  queue = tracks.map((track) => ({ track: { ...track } }));
  originalQueue = null;
  index = queue.length > 0 ? 0 : -1;
  active = index >= 0;
  mode = active ? "personalFm" : "queue";
  return active;
};

export {
  findQueueWorkBlockRange,
  partitionQueueWorkBlocks,
  queueItemWorkBlockKey,
  type QueueWorkBlock,
} from "@main/services/nowPlaying";

export const shuffleQueuePreservingWorks = (
  items: readonly PlaybackQueueItem[],
  currentIndex: number,
  rng: () => number = Math.random,
): { queue: PlaybackQueueItem[]; index: number; activeBlockEnd: number } => {
  if (items.length <= 1) {
    const nextIndex = items.length === 1 ? 0 : -1;
    return { queue: [...items], index: nextIndex, activeBlockEnd: nextIndex };
  }
  const safeIndex = currentIndex >= 0 && currentIndex < items.length ? currentIndex : 0;
  const blocks = nowPlaying.partitionQueueWorkBlocks(items);
  const activeBlockIdx = Math.max(
    0,
    blocks.findIndex((block) => block.start <= safeIndex && safeIndex <= block.end),
  );
  const activeBlock = blocks[activeBlockIdx];
  const offsetInBlock = safeIndex - activeBlock.start;
  const restBlocks = blocks.filter((_, blockIndex) => blockIndex !== activeBlockIdx);
  for (let i = restBlocks.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [restBlocks[i], restBlocks[j]] = [restBlocks[j], restBlocks[i]];
  }
  const nextQueue = [...activeBlock.items, ...restBlocks.flatMap((block) => block.items)];
  return {
    queue: nextQueue,
    index: offsetInBlock,
    activeBlockEnd: activeBlock.items.length - 1,
  };
};

const shuffleKeepingCurrent = (): number => {
  const result = shuffleQueuePreservingWorks(queue, index);
  queue = result.queue;
  index = result.index;
  return result.activeBlockEnd;
};

export type PlayWorkAction = "replace" | "play-next" | "append";

export interface PlayWorkInput {
  tracks: Track[];
  workId?: string;
  workTitle?: string;
  startIndex?: number;
  action: PlayWorkAction;
  autoPlay?: boolean;
  loadCurrent?: boolean;
  context?: PlaybackContext;
}

export const playWork = async (input: PlayWorkInput): Promise<PlaybackSessionSnapshot> => {
  if (input.tracks.length === 0) return snapshot();
  const resolvedWorkId = input.workId?.trim() || input.tracks.find((t) => t.workId)?.workId;
  const resolvedWorkTitle =
    input.workTitle?.trim() || input.tracks.find((t) => t.workTitle)?.workTitle;
  const groupId = `work:${resolvedWorkId ?? input.tracks[0].id}:${Date.now()}:${++workGroupSeq}`;
  const items: PlaybackQueueItem[] = input.tracks.map((track) => ({
    track: { ...track },
    ...(input.context ? { context: input.context } : {}),
    groupId,
    ...(resolvedWorkTitle ? { groupTitle: resolvedWorkTitle } : {}),
    ...(resolvedWorkId ?? track.workId ? { workId: resolvedWorkId ?? track.workId } : {}),
  }));

  if (input.action === "replace") {
    const safeStart = Math.max(0, Math.min(Math.trunc(input.startIndex ?? 0), items.length - 1));
    return replaceQueue(items, safeStart, input.autoPlay !== false, input.loadCurrent !== false);
  }
  if (input.action === "append") {
    return appendQueue(items);
  }
  const activeBlock = nowPlaying.findQueueWorkBlockRange(queue, index);
  const insertAt = activeBlock ? activeBlock.end + 1 : index >= 0 ? index + 1 : 0;
  return insertQueue(items, insertAt);
};

export const replaceQueue = async (
  items: PlaybackQueueItem[],
  startIndex = 0,
  autoPlay = true,
  loadCurrent = true,
): Promise<PlaybackSessionSnapshot> => {
  invalidatePlaybackPreload();
  leavePersonalFmMode();
  if (items.length === 0) {
    await clearQueue(loadCurrent);
    return snapshot();
  }
  queue = cloneQueue(items);
  originalQueue = null;
  index = Math.max(0, Math.min(startIndex, queue.length - 1));
  if (shuffle === "on") {
    originalQueue = cloneQueue(queue);
    shuffleKeepingCurrent();
  }
  active = true;
  publish();
  if (loadCurrent) await loadIndexWithPolicy(index, autoPlay);
  return snapshot();
};

export const playTrack = async (track: Track, autoPlay = true): Promise<PlaybackSessionSnapshot> =>
  replaceQueue([{ track }], 0, autoPlay);

export const appendQueue = (items: PlaybackQueueItem[]): PlaybackSessionSnapshot => {
  leavePersonalFmMode();
  queue.push(...cloneQueue(items));
  if (originalQueue) originalQueue.push(...cloneQueue(items));
  if (queue.length > 0) active = true;
  publish();
  scheduleNextPlaybackPreload();
  return snapshot();
};

export const insertQueue = (
  items: PlaybackQueueItem[],
  insertIndex: number,
): PlaybackSessionSnapshot => {
  if (items.length === 0) return snapshot();
  leavePersonalFmMode();
  const safeIndex = Math.max(0, Math.min(insertIndex, queue.length));
  const entries = cloneQueue(items);
  queue.splice(safeIndex, 0, ...entries);
  if (safeIndex <= index) index += entries.length;
  if (originalQueue) originalQueue.push(...cloneQueue(items));
  active = queue.length > 0;
  publish();
  scheduleNextPlaybackPreload();
  return snapshot();
};

export const removeQueueIndex = async (
  removeIndex: number,
  loadCurrent = true,
): Promise<PlaybackSessionSnapshot> => {
  if (removeIndex < 0 || removeIndex >= queue.length) return snapshot();
  invalidatePlaybackPreload();
  leavePersonalFmMode();
  const removingCurrent = removeIndex === index;
  const [removed] = queue.splice(removeIndex, 1);
  if (queue.length === 0) {
    await clearQueue(true);
    return snapshot();
  }
  if (removeIndex < index) index--;
  if (originalQueue && removed) {
    originalQueue = originalQueue.filter((item) => item.track.id !== removed.track.id);
  }
  if (removingCurrent) {
    index = Math.min(removeIndex, queue.length - 1);
    publish();
    if (loadCurrent) await loadIndexWithPolicy(index, true);
  } else {
    publish();
    scheduleNextPlaybackPreload();
  }
  return snapshot();
};

export const clearQueue = async (stop = false): Promise<void> => {
  ++loadGeneration;
  leavePersonalFmMode();
  sourceRecoveryAttempts = 0;
  invalidatePlaybackPreload();
  queue = [];
  originalQueue = null;
  index = -1;
  active = false;
  nowPlaying.clear();
  clearActiveCueRange();
  if (stop) stopCurrentOutputBestEffort();
  publish();
};

export const play = async (): Promise<void> => {
  const state = isUpnpSelected()
    ? getUpnpOutputStatus().state
    : isSqueezeliteSelected()
      ? getSqueezeliteOutputStatus().state
      : getPlayer().getStatus().state;
  if (queue.length > 0 && (index < 0 || state === "stopped" || state === "idle")) {
    await loadIndexWithPolicy(Math.max(0, index), true);
    return;
  }
  if (isUpnpSelected()) {
    await playUpnpOutput();
    scheduleNextPlaybackPreload();
    return;
  }
  if (isSqueezeliteSelected()) {
    await playSqueezeliteOutput();
    scheduleNextPlaybackPreload();
    return;
  }
  await getPlayer().play();
};

export const pause = (): void => {
  if (isUpnpSelected()) {
    void pauseUpnpOutput().catch((error) =>
      playerLog.warn(`[upnp] pause failed: ${String(error)}`),
    );
    return;
  }
  if (isSqueezeliteSelected()) {
    void pauseSqueezeliteOutput().catch((error) =>
      playerLog.warn(`[squeezelite] pause failed: ${String(error)}`),
    );
    return;
  }
  getPlayer().pause();
};
export const stop = (): void => {
  ++loadGeneration;
  invalidatePlaybackPreload();
  clearActiveCueRange();
  stopCurrentOutputBestEffort();
};
export const seek = (positionMs: number): Promise<void> =>
  isUpnpSelected()
    ? seekUpnpOutput(Math.max(0, positionMs))
    : isSqueezeliteSelected()
      ? seekSqueezeliteOutput(Math.max(0, positionMs))
      : getPlayer().seek(toEnginePositionMs(Math.max(0, positionMs)) / 1000);

export const reloadCurrent = async (forcePlay?: boolean): Promise<boolean> => {
  if (!ownsPlayback() || index < 0 || index >= queue.length) return false;
  const currentStatus = getPlaybackStatus();
  const state = currentStatus.state;
  const shouldPlay = forcePlay ?? state === "playing";
  const resumePositionMs = currentStatus.position;
  invalidatePlaybackPreload();
  try {
    await loadIndex(index, false, { preserveListenBrainzSession: true });
    if (resumePositionMs > 0) await seek(resumePositionMs);
    if (shouldPlay) await play();
    return true;
  } catch (error) {
    const code = error instanceof CorePlaybackLoadError ? error.code : ErrorCode.UNKNOWN;
    publishPlaybackError(code);
    playerLog.warn(`[session] reload current failed code=${code}: ${String(error)}`);
    return false;
  }
};

export const reinitOutput = async (): Promise<void> => {
  if (isUpnpSelected() || isSqueezeliteSelected() || !ownsPlayback() || index < 0 || index >= queue.length) return;
  const currentStatus = getPlaybackStatus();
  const shouldPlay = currentStatus.state === "playing";
  const resumePositionMs = currentStatus.position;
  invalidatePlaybackPreload();
  try {
    await loadIndex(index, false, { preserveListenBrainzSession: true });
    if (resumePositionMs > 0) await seek(resumePositionMs);
    if (shouldPlay) await play();
  } catch (error) {
    const code = error instanceof CorePlaybackLoadError ? error.code : ErrorCode.UNKNOWN;
    publishPlaybackError(code);
    playerLog.warn(`[session] explicit output reinit failed code=${code}: ${String(error)}`);
    throw error;
  } finally {
    scheduleNextPlaybackPreload();
  }
};

export const startPersonalFm = async (
  options?: PersonalFmOptions,
  autoPlay = true,
): Promise<PlaybackSessionSnapshot> => {
  invalidatePlaybackPreload();
  const tracks = await startPersonalFmPool(options);
  if (!applyPersonalFmPool(tracks)) {
    publishPlaybackError(ErrorCode.NETEASE_UNAVAILABLE);
    publish();
    return snapshot();
  }
  publish();
  await loadIndexWithPolicy(0, autoPlay);
  return snapshot();
};

const advancePersonalFm = async (loadCurrent = true): Promise<boolean> => {
  invalidatePlaybackPreload();
  const tracks = await advancePersonalFmPool();
  if (!applyPersonalFmPool(tracks)) {
    stopCurrentOutputBestEffort();
    nowPlaying.onPlayStateChange("stopped");
    publish();
    return false;
  }
  publish();
  if (loadCurrent) await loadIndexWithPolicy(0, true);
  else scheduleNextPlaybackPreload();
  return true;
};

export const dislikePersonalFm = async (playedSec?: number): Promise<PlaybackSessionSnapshot> => {
  if (mode !== "personalFm") return snapshot();
  invalidatePlaybackPreload();
  const tracks = await dislikePersonalFmCurrent(playedSec);
  if (!applyPersonalFmPool(tracks)) {
    stopCurrentOutputBestEffort();
    nowPlaying.onPlayStateChange("stopped");
    publish();
    return snapshot();
  }
  publish();
  await loadIndexWithPolicy(0, true);
  return snapshot();
};

export const selectIndex = async (
  targetIndex: number,
  loadCurrent = true,
  autoPlay = true,
): Promise<PlaybackSessionSnapshot> => {
  if (targetIndex < 0 || targetIndex >= queue.length) return snapshot();
  invalidatePlaybackPreload();
  index = targetIndex;
  active = true;
  publish();
  if (loadCurrent) await loadIndexWithPolicy(index, autoPlay);
  return snapshot();
};

export const next = async (loadCurrent = true): Promise<boolean> => {
  if (!ownsPlayback()) return false;
  if (mode === "personalFm") return advancePersonalFm(loadCurrent);
  if (index + 1 >= queue.length && repeat === "off") {
    ++loadGeneration;
    invalidatePlaybackPreload();
    stopCurrentOutputBestEffort();
    nowPlaying.onPlayStateChange("stopped");
    publish();
    return false;
  }
  if (shuffle === "on" && index >= queue.length - 1 && queue.length > 1) {
    const activeBlockEnd = shuffleKeepingCurrent();
    publish();
    const nextBlockStart = activeBlockEnd + 1 < queue.length ? activeBlockEnd + 1 : 0;
    await selectIndex(nextBlockStart, loadCurrent, true);
    return true;
  }
  const target = index + 1 >= queue.length ? 0 : index + 1;
  await selectIndex(target, loadCurrent, true);
  return true;
};

export const prev = async (loadCurrent = true): Promise<boolean> => {
  if (!ownsPlayback() || mode === "personalFm") return false;
  const target = index - 1 < 0 ? queue.length - 1 : index - 1;
  await selectIndex(target, loadCurrent, true);
  return true;
};

export const nextWork = async (loadCurrent = true): Promise<boolean> => {
  if (!ownsPlayback()) return false;
  if (mode === "personalFm") return advancePersonalFm(loadCurrent);
  const block = nowPlaying.findQueueWorkBlockRange(queue, index);
  const blockStart = block ? block.start : Math.max(0, index);
  const blockEnd = block ? block.end : Math.max(0, index);
  if (blockEnd + 1 < queue.length) {
    await selectIndex(blockEnd + 1, loadCurrent, true);
    return true;
  }
  if (repeat === "work") {
    await selectIndex(blockStart, loadCurrent, true);
    return true;
  }
  if (repeat === "list") {
    if (shuffle === "on" && queue.length > 1) {
      const activeBlockEnd = shuffleKeepingCurrent();
      publish();
      const nextBlockStart = activeBlockEnd + 1 < queue.length ? activeBlockEnd + 1 : 0;
      await selectIndex(nextBlockStart, loadCurrent, true);
      return true;
    }
    await selectIndex(0, loadCurrent, true);
    return true;
  }
  return false;
};

export const prevWork = async (loadCurrent = true): Promise<boolean> => {
  if (!ownsPlayback() || mode === "personalFm") return false;
  const block = nowPlaying.findQueueWorkBlockRange(queue, index);
  const blockStart = block ? block.start : Math.max(0, index);
  if (index > blockStart) {
    await selectIndex(blockStart, loadCurrent, true);
    return true;
  }
  if (blockStart > 0) {
    const prevBlock = nowPlaying.findQueueWorkBlockRange(queue, blockStart - 1);
    const target = prevBlock ? prevBlock.start : blockStart - 1;
    await selectIndex(target, loadCurrent, true);
    return true;
  }
  if (repeat === "list") {
    const lastBlock = nowPlaying.findQueueWorkBlockRange(queue, queue.length - 1);
    const target = lastBlock ? lastBlock.start : queue.length - 1;
    await selectIndex(target, loadCurrent, true);
    return true;
  }
  if (repeat === "work") {
    await selectIndex(0, loadCurrent, true);
    return true;
  }
  return false;
};

export const findQueueBlockByGroupId = (
  items: readonly PlaybackQueueItem[],
  groupId: string,
): nowPlaying.QueueWorkBlock | null => {
  const target = groupId.trim();
  if (!target) return null;
  const blocks = nowPlaying.partitionQueueWorkBlocks(items);
  return (
    blocks.find(
      (block) =>
        block.items[0]?.groupId === target ||
        block.key === target ||
        block.key === `group:${target}`,
    ) ??
    blocks.find((block) => (block.items[0]?.workId ?? block.items[0]?.track.workId) === target) ??
    null
  );
};

export const moveQueueGroup = (
  groupId: string,
  toIndex: number,
): PlaybackSessionSnapshot | null => {
  const block = findQueueBlockByGroupId(queue, groupId);
  if (!block) return null;
  const blockLength = block.items.length;
  const clampedTo = Math.max(0, Math.min(Math.trunc(toIndex), queue.length));
  if (clampedTo >= block.start && clampedTo <= block.end) return snapshot();

  leavePersonalFmMode();
  const activeItem = index >= 0 && index < queue.length ? queue[index] : null;
  const movingDown = clampedTo > block.end;
  const moved = queue.splice(block.start, blockLength);
  let insertAt = movingDown ? clampedTo - blockLength : clampedTo;
  insertAt = Math.max(0, Math.min(insertAt, queue.length));

  const remainingBlocks = nowPlaying.partitionQueueWorkBlocks(queue);
  if (movingDown && insertAt === block.start) {
    const neighbor = remainingBlocks.find((entry) => entry.start === block.start);
    if (neighbor) insertAt = neighbor.end + 1;
  } else {
    const splitBlock = remainingBlocks.find(
      (entry) =>
        entry.key !== null &&
        entry.items.length > 1 &&
        entry.start < insertAt &&
        insertAt <= entry.end,
    );
    if (splitBlock) insertAt = movingDown ? splitBlock.end + 1 : splitBlock.start;
  }

  queue.splice(insertAt, 0, ...moved);
  if (activeItem) {
    const nextIndex = queue.indexOf(activeItem);
    if (nextIndex >= 0) index = nextIndex;
  }
  publish();
  scheduleNextPlaybackPreload();
  return snapshot();
};

export const removeQueueGroup = async (
  groupId: string,
  loadCurrent = true,
): Promise<PlaybackSessionSnapshot | null> => {
  const block = findQueueBlockByGroupId(queue, groupId);
  if (!block) return null;
  invalidatePlaybackPreload();
  leavePersonalFmMode();
  const removingCurrent = index >= block.start && index <= block.end;
  const activeItem = !removingCurrent && index >= 0 && index < queue.length ? queue[index] : null;
  const removed = queue.splice(block.start, block.items.length);
  if (queue.length === 0) {
    await clearQueue(loadCurrent);
    return snapshot();
  }
  if (originalQueue) {
    const explicitGroupId = block.items[0]?.groupId;
    if (explicitGroupId) {
      originalQueue = originalQueue.filter((item) => item.groupId !== explicitGroupId);
    } else if (block.key) {
      originalQueue = originalQueue.filter(
        (item) => nowPlaying.queueItemWorkBlockKey(item) !== block.key,
      );
    } else {
      const removedIds = new Set(removed.map((item) => item.track.id));
      originalQueue = originalQueue.filter((item) => !removedIds.has(item.track.id));
    }
  }
  if (removingCurrent) {
    index = Math.min(block.start, queue.length - 1);
    publish();
    if (loadCurrent) await loadIndexWithPolicy(index, true);
  } else {
    if (activeItem) {
      const nextIndex = queue.indexOf(activeItem);
      if (nextIndex >= 0) index = nextIndex;
    }
    publish();
    scheduleNextPlaybackPreload();
  }
  return snapshot();
};

export const updateQueueItem = (
  itemIndex: number,
  item: PlaybackQueueItem,
): PlaybackSessionSnapshot => {
  if (itemIndex < 0 || itemIndex >= queue.length) return snapshot();
  const previousId = queue[itemIndex].track.id;
  queue[itemIndex] = cloneQueue([item])[0];
  if (originalQueue) {
    originalQueue = originalQueue.map((entry) =>
      entry.track.id === previousId ? cloneQueue([item])[0] : entry,
    );
  }
  publish();
  scheduleNextPlaybackPreload();
  return snapshot();
};

export const moveQueue = (fromIndex: number, toIndex: number): PlaybackSessionSnapshot => {
  if (
    fromIndex === toIndex ||
    fromIndex < 0 ||
    fromIndex >= queue.length ||
    toIndex < 0 ||
    toIndex >= queue.length
  ) {
    return snapshot();
  }
  leavePersonalFmMode();
  const [item] = queue.splice(fromIndex, 1);
  queue.splice(toIndex, 0, item);
  if (index === fromIndex) index = toIndex;
  else if (fromIndex < index && toIndex >= index) index--;
  else if (fromIndex > index && toIndex <= index) index++;
  publish();
  scheduleNextPlaybackPreload();
  return snapshot();
};

export const removeServerTracks = (serverId: string): PlaybackSessionSnapshot => {
  invalidatePlaybackPreload();
  const currentId = index >= 0 && index < queue.length ? queue[index].track.id : null;
  const keep = (item: PlaybackQueueItem): boolean =>
    !(item.track.source === "streaming" && item.track.serverId === serverId);
  const nextQueue = queue.filter(keep);
  if (nextQueue.length === queue.length) return snapshot();
  queue = nextQueue;
  if (originalQueue) originalQueue = originalQueue.filter(keep);
  if (queue.length === 0) {
    index = -1;
    active = false;
  } else if (currentId) {
    const nextIndex = queue.findIndex((item) => item.track.id === currentId);
    index = nextIndex >= 0 ? nextIndex : Math.min(Math.max(index, 0), queue.length - 1);
  } else {
    index = Math.min(Math.max(index, 0), queue.length - 1);
  }
  publish();
  if (currentId && queue[index]?.track.id === currentId) scheduleNextPlaybackPreload();
  return snapshot();
};

export const updateQueueTracks = (updates: Track[]): PlaybackSessionSnapshot => {
  if (updates.length === 0) return snapshot();
  const byId = new Map(updates.map((track) => [track.id, track]));
  const replace = (items: PlaybackQueueItem[]): PlaybackQueueItem[] =>
    items.map((item) => ({ ...item, track: byId.get(item.track.id) ?? item.track }));
  queue = replace(queue);
  if (originalQueue) originalQueue = replace(originalQueue);
  publish();
  scheduleNextPlaybackPreload();
  return snapshot();
};

export const setRepeat = (mode: RepeatMode): PlaybackSessionSnapshot => {
  repeat = mode;
  publish();
  scheduleNextPlaybackPreload();
  return snapshot();
};

export const setShuffle = (mode: ShuffleMode): PlaybackSessionSnapshot => {
  if (mode === shuffle) return snapshot();
  const currentId = index >= 0 && index < queue.length ? queue[index].track.id : null;
  const currentGroupId = index >= 0 && index < queue.length ? queue[index].groupId : undefined;
  if (mode === "on" && queue.length > 1) {
    originalQueue = cloneQueue(queue);
    shuffleKeepingCurrent();
  } else if (mode === "off" && originalQueue) {
    queue = cloneQueue(originalQueue);
    originalQueue = null;
    const exactIndex =
      currentId && currentGroupId
        ? queue.findIndex((item) => item.groupId === currentGroupId && item.track.id === currentId)
        : -1;
    index =
      exactIndex >= 0
        ? exactIndex
        : currentId
          ? Math.max(
              0,
              queue.findIndex((item) => item.track.id === currentId),
            )
          : 0;
  }
  shuffle = mode;
  publish();
  scheduleNextPlaybackPreload();
  return snapshot();
};

export const setAutoClose = (
  durationMin: number,
  waitSongEnd: boolean,
  waitMode?: PlaybackAutoCloseWaitMode,
): PlaybackSessionSnapshot => {
  const duration = Math.max(1, Math.round(Number.isFinite(durationMin) ? durationMin : 1));
  const resolvedWaitMode = resolveAutoCloseWaitMode(waitSongEnd, waitMode);
  autoClose = {
    enabled: true,
    duration,
    endTime: Date.now() + duration * 60_000,
    waitSongEnd: resolvedWaitMode !== "none",
    waitMode: resolvedWaitMode,
    pendingStopOnEnd: false,
  };
  invalidatePlaybackPreload();
  scheduleAutoCloseDeadline();
  publish();
  scheduleNextPlaybackPreload();
  return snapshot();
};

export const cancelAutoClose = (): PlaybackSessionSnapshot => {
  resetAutoClose();
  publish();
  scheduleNextPlaybackPreload();
  return snapshot();
};

export const onNativeDirectTrackBoundary = (
  generation: number,
  eventDurationMs: number,
): boolean => {
  if (!ownsPlayback()) return false;
  if (lastNativeDirectBoundaryGeneration === generation) return true;
  lastNativeDirectBoundaryGeneration = generation;

  const recoverAuthoritativeQueue = async (): Promise<void> => {
    getPlayer().stop();
    if (!ownsPlayback()) return;
    const repeatTarget =
      mode !== "personalFm" ? resolveNaturalEndTargetIndex(queue, index, repeat) : null;
    if (repeatTarget !== null) {
      await selectIndex(repeatTarget, true, true);
      return;
    }
    await next();
  };

  const prepared = consumeDirectPlaybackBoundary(generation, queue);
  if (!prepared) {
    playerLog.warn(
      `[session] stale Direct boundary generation=${generation}, restoring queue authority`,
    );
    void recoverAuthoritativeQueue().catch((error) =>
      playerLog.error("[session] Direct boundary recovery failed", error),
    );
    return true;
  }

  try {
    const track = enrichLocalTrackFromMediaInfo(prepared.item.track, prepared.directMediaInfo);
    const item = { ...prepared.item, track };
    const duration = Math.max(track.duration || 0, eventDurationMs || 0);
    commitDirectPlaybackBoundary(prepared.directSource, duration, track, item.context);
    commitGaplessSessionProjection(
      prepared.queueIndex,
      item,
      prepared.directSource,
      duration,
      prepared.directDetail,
      prepared.directMediaInfo,
    );
  } catch (error) {
    playerLog.error(`[session] Direct boundary commit failed: ${String(error)}`);
    void recoverAuthoritativeQueue().catch((recoveryError) =>
      playerLog.error("[session] Direct boundary recovery failed", recoveryError),
    );
  }
  return true;
};

const commitGaplessSessionProjection = (
  queueIndex: number,
  item: PlaybackQueueItem,
  source: string,
  duration: number,
  detail?: TrackDetail,
  mediaInfo?: MediaInfo,
  remoteStatus?: { state: PlayerStatus["state"]; position: number },
): void => {
  const track = item.track;
  if (mode === "personalFm") {
    queue = alignPersonalFmPool(queueIndex).map((fmTrack) => ({ track: fmTrack }));
    originalQueue = null;
    index = queue.length > 0 ? 0 : -1;
  } else {
    queue[queueIndex] = { ...queue[queueIndex], ...item, track: { ...track } };
    if (originalQueue) {
      originalQueue = originalQueue.map((original) =>
        original.track.id === track.id ? { ...original, track: { ...track } } : original,
      );
    }
    index = queueIndex;
  }
  active = index >= 0;
  sourceRecoveryAttempts = 0;
  const playing = !remoteStatus || remoteStatus.state === "playing";
  nowPlaying.update({ ...track, duration }, detail ?? null);
  nowPlaying.onPosition(remoteStatus?.position ?? 0, playing);
  nowPlaying.onPlayStateChange(remoteStatus?.state ?? "playing");
  publish();
  publishTrackLoaded(item, source, playing, detail, {
    ...mediaInfo,
    duration,
    quality: mediaInfo?.quality ?? detail?.quality,
  });
  scheduleNextPlaybackPreload();
};

export const onNativeProcessedTrackBoundary = (
  generation: number,
  eventDurationMs: number,
): boolean => {
  if (!ownsPlayback()) return false;
  if (lastNativeProcessedBoundaryGeneration === generation) return true;
  lastNativeProcessedBoundaryGeneration = generation;

  const recoverAuthoritativeQueue = async (): Promise<void> => {
    getPlayer().stop();
    if (!ownsPlayback()) return;
    const repeatTarget =
      mode !== "personalFm" ? resolveNaturalEndTargetIndex(queue, index, repeat) : null;
    if (repeatTarget !== null) {
      await selectIndex(repeatTarget, true, true);
      return;
    }
    await next();
  };

  const prepared = consumeProcessedPlaybackBoundary(generation, queue);
  if (!prepared) {
    playerLog.warn(
      `[session] stale processed boundary generation=${generation}, restoring queue authority`,
    );
    void recoverAuthoritativeQueue().catch((error) =>
      playerLog.error("[session] processed boundary recovery failed", error),
    );
    return true;
  }

  try {
    const track = enrichLocalTrackFromMediaInfo(prepared.item.track, prepared.processedMediaInfo);
    const item = { ...prepared.item, track };
    const duration = Math.max(track.duration || 0, eventDurationMs || 0);
    commitProcessedPlaybackBoundary(prepared.processedSource, duration, track, item.context);
    commitGaplessSessionProjection(
      prepared.queueIndex,
      item,
      prepared.processedSource,
      duration,
      prepared.processedDetail,
      prepared.processedMediaInfo,
    );
  } catch (error) {
    playerLog.error(`[session] processed boundary commit failed: ${String(error)}`);
    void recoverAuthoritativeQueue().catch((recoveryError) =>
      playerLog.error("[session] processed boundary recovery failed", recoveryError),
    );
  }
  return true;
};

const consumeAutoCloseOnEnded = (): boolean => {
  if (!shouldAutoCloseStopAtTrackEnd(autoClose, queue, index)) return false;
  getPlayer().pause();
  resetAutoClose();
  publish();
  scheduleNextPlaybackPreload();
  return true;
};

const advanceAfterNaturalEnd = (): void => {
  if (consumeAutoCloseOnEnded()) return;
  const repeatTarget =
    mode !== "personalFm" ? resolveNaturalEndTargetIndex(queue, index, repeat) : null;
  const advance =
    repeatTarget !== null ? selectIndex(repeatTarget, true, true).then(() => true) : next();
  void advance.catch((error) => playerLog.error("[session] automatic next failed", error));
};

export const onNativePosition = (enginePositionMs: number): boolean => {
  if (!ownsPlayback() || isUpnpSelected() || isSqueezeliteSelected()) return false;
  if (isActiveDirectCueSegment()) return false;
  const track = queue[index]?.track;
  const cueEndMs = track?.cueEndMs;
  if (
    cueEndMs == null ||
    !Number.isFinite(cueEndMs) ||
    getPlayer().getStatus().state !== "playing" ||
    enginePositionMs < cueEndMs
  ) {
    return false;
  }
  if (cueBoundaryGeneration === loadGeneration) return true;

  cueBoundaryGeneration = loadGeneration;
  getPlayer().pauseImmediately();
  advanceAfterNaturalEnd();
  return true;
};

export const onNativeEnded = (): boolean => {
  if (!ownsPlayback()) return false;
  advanceAfterNaturalEnd();
  return true;
};

export const onNativeSourceError = (): boolean => {
  if (!ownsPlayback()) return false;
  const track = queue[index]?.track;
  if (!track) return false;

  const advance = async (): Promise<void> => {
    if (mode === "personalFm") {
      await next();
      return;
    }
    if (queue.length <= 1) {
      ++loadGeneration;
      invalidatePlaybackPreload();
      getPlayer().stop();
      nowPlaying.onPlayStateChange("stopped");
      active = false;
      publish();
      return;
    }
    await next();
  };

  if (shouldRetryPlaybackSource(track, sourceRecoveryAttempts)) {
    sourceRecoveryAttempts++;
    playerLog.warn(`[session] source error, fresh resolve once: ${track.title}`);
    void loadIndex(index, true, {
      sourceRecovery: true,
      preserveListenBrainzSession: true,
    }).catch(async (error) => {
      playerLog.warn(`[session] source recovery failed, advancing: ${String(error)}`);
      try {
        await advance();
      } catch (advanceError) {
        playerLog.error("[session] source-error advance failed", advanceError);
      }
    });
    return true;
  }

  void advance().catch((error) => playerLog.error("[session] source-error advance failed", error));
  return true;
};

export const getOutputDevices = (): AudioDevice[] => getPlayer().getOutputDevices();
export const scanDirettaDevices = (): Promise<AudioDevice[]> => getPlayer().scanDirettaDevices();
export const scanUpnpOutputDevices = (): Promise<AudioDevice[]> =>
  scanUpnpDevices().catch((error) => {
    playerLog.debug(`[upnp] discovery skipped: ${String(error)}`);
    return [];
  });

export const scanSqueezeliteOutputDevices = (): Promise<AudioDevice[]> =>
  scanSqueezeliteDevices().catch((error) => {
    playerLog.debug(`[squeezelite] discovery skipped: ${String(error)}`);
    return [];
  });

const stopUpnpOutputForSwitch = async (): Promise<void> => {
  try {
    await stopUpnpOutput();
  } catch (error) {
    playerLog.warn(`[upnp] previous output stop failed during switch: ${String(error)}`);
  }
};

const stopSqueezeliteOutputForSwitch = async (): Promise<void> => {
  try {
    await stopSqueezeliteOutput();
  } catch (error) {
    playerLog.warn(`[squeezelite] previous output stop failed during switch: ${String(error)}`);
  }
};

const syncNativeAlsaModeForTarget = (
  player: ReturnType<typeof getPlayer>,
  deviceId: string | null | undefined,
): void => {
  if (!deviceId || !isDirectAlsaHardwareOutput(deviceId)) return;
  player.setAlsaPlaybackMode(getAlsaPlaybackMode());
};

const isNativeDsdPlaybackSource = (track: Track, source: string): boolean => {
  const nativeSource = toNativeSacdPlaybackSource(source, track.track, track.duration) ?? source;
  if (parseSacdPlaybackSource(nativeSource)) return true;
  if (/\.(?:dsf|dff|dsdiff)(?:$|[?#])/i.test(nativeSource)) return true;
  if (track.quality?.bitsPerSample === 1) return true;
  return /(?:^|[^a-z])(?:dsd|dst|dsf|dff)(?:[^a-z]|$)/i.test(track.quality?.codec ?? "");
};

const shouldReloadOnOutputSwitch = (state: string): boolean =>
  ownsPlayback() &&
  index >= 0 &&
  index < queue.length &&
  (state === "playing" || state === "paused");

const materializeSwitchTarget = async (resolved: ResolvedPlaybackSource) => {
  const cached = resolved.cacheAfterLoad ? await resolved.cacheAfterLoad() : null;
  const source = cached ?? (await materializeDirectInput(resolved.source));
  const targetResolved: ResolvedPlaybackSource = {
    ...resolved,
    source,
    provider: cached ? "cache" : resolved.provider,
    cacheAfterLoad: undefined,
  };
  return { targetResolved, managedDirectInput: cached ? null : source };
};

const prepareNativeOutputSwitch = async (deviceId: string | null) => {
  const item = queue[index];
  const previousResolved = await resolvePlaybackSource(item.track);
  if (
    isAlsaProcessedOutput(deviceId) &&
    isNativeDsdPlaybackSource(item.track, previousResolved.source)
  ) {
    throw new Error("Native DSD requires ALSA direct mode");
  }

  const { targetResolved, managedDirectInput } =
    isLocalDirectOutput(deviceId) && /^https?:\/\//i.test(previousResolved.source)
      ? await materializeSwitchTarget(previousResolved)
      : { targetResolved: previousResolved, managedDirectInput: null };
  return { previousResolved, targetResolved, managedDirectInput };
};

const assertOutputSwitchTrackUnchanged = (
  playbackGeneration: number,
  currentTrackId: string | null,
  managedDirectInput: string | null,
  switchName: "native output" | "output",
): void => {
  if (loadGeneration === playbackGeneration && queue[index]?.track.id === currentTrackId) return;
  if (managedDirectInput) void discardDirectInput(managedDirectInput);
  throw new Error(`playback changed while preparing ${switchName} switch`);
};

const reloadOutputTrack = async (
  resolved: ResolvedPlaybackSource,
  resumePositionMs: number,
  resumePlaying: boolean,
): Promise<void> => {
  await loadIndex(index, false, {
    resolvedOverride: resolved,
    preserveListenBrainzSession: true,
  });
  if (resumePositionMs > 0) await seek(resumePositionMs);
  if (resumePlaying) await play();
};

export const setOutputDevice = async (deviceId: string | null): Promise<void> => {
  assertCoreDirettaPrivilege(deviceId);
  invalidatePlaybackPreload();
  const player = getPlayer();
  const previousPreference = store.get("player.outputDevice");

  if (isUpnpOutput(deviceId)) {
    await prepareUpnpOutput(deviceId!);
    if (deviceId === previousPreference) {
      selectUpnpOutput(deviceId!);
      scheduleNextPlaybackPreload();
      return;
    }
    const previousWasUpnp = isUpnpOutput(previousPreference);
    const previousWasSqueezelite = isSqueezeliteOutput(previousPreference);
    const state = previousWasUpnp
      ? getUpnpOutputStatus().state
      : previousWasSqueezelite
        ? getSqueezeliteOutputStatus().state
        : (player.getStatus().state as PlayerStatus["state"]);
    const shouldReloadCurrent = shouldReloadOnOutputSwitch(state);
    const resumePositionMs = shouldReloadCurrent
      ? previousWasUpnp
        ? getUpnpOutputStatus().position
        : previousWasSqueezelite
          ? getSqueezeliteOutputStatus().position
          : toDisplayPositionMs(toMs(player.getPosition()))
      : 0;
    const shouldResumePlaying =
      state === "playing" &&
      store.get("player.pauseOnDeviceSwitch") !== true &&
      !isLocalDirectOutput(deviceId);
    const playbackGeneration = loadGeneration;
    const currentTrackId = shouldReloadCurrent ? (queue[index]?.track.id ?? null) : null;
    let previousResolved: ResolvedPlaybackSource | null = null;

    if (shouldReloadCurrent) {
      previousResolved = await resolvePlaybackSource(queue[index].track);
      assertUpnpResolvedTrackSupported(queue[index], previousResolved);
      if (loadGeneration !== playbackGeneration || queue[index]?.track.id !== currentTrackId) {
        throw new Error("playback changed while preparing UPnP output switch");
      }
    }

    try {
      if (previousWasUpnp) await stopUpnpOutputForSwitch();
      else if (previousWasSqueezelite) {
        await stopSqueezeliteOutputForSwitch();
        await releaseSqueezeliteOutput();
      } else if (shouldReloadCurrent) player.stop();

      selectUpnpOutput(deviceId!);
      store.set("player.outputDevice", deviceId);
      publishCoreControlEvent({
        type: "deviceChanged",
        data: { defaultDevice: null },
      });

      if (previousResolved) {
        await reloadOutputTrack(previousResolved, resumePositionMs, shouldResumePlaying);
      }
    } catch (switchError) {
      try {
        if (previousWasUpnp && previousPreference) {
          selectUpnpOutput(previousPreference);
          store.set("player.outputDevice", previousPreference);
        } else if (previousWasSqueezelite && previousPreference) {
          await releaseUpnpOutput();
          selectSqueezeliteOutput(previousPreference);
          store.set("player.outputDevice", previousPreference);
        } else {
          store.set("player.outputDevice", previousPreference ?? null);
          await releaseUpnpOutput();
          await player.setOutputDevice(previousPreference ?? undefined);
        }
        if (previousResolved) {
          await reloadOutputTrack(previousResolved, resumePositionMs, state === "playing");
        }
      } catch (rollbackError) {
        playerLog.error(`[session] UPnP output rollback failed: ${String(rollbackError)}`);
      }
      throw switchError;
    } finally {
      scheduleNextPlaybackPreload();
    }
    return;
  }

  if (isSqueezeliteOutput(deviceId)) {
    await prepareSqueezeliteOutput(deviceId!);
    if (deviceId === previousPreference) {
      selectSqueezeliteOutput(deviceId!);
      scheduleNextPlaybackPreload();
      return;
    }
    const previousWasUpnp = isUpnpOutput(previousPreference);
    const previousWasSqueezelite = isSqueezeliteOutput(previousPreference);
    const state = previousWasUpnp
      ? getUpnpOutputStatus().state
      : previousWasSqueezelite
        ? getSqueezeliteOutputStatus().state
        : (player.getStatus().state as PlayerStatus["state"]);
    const shouldReloadCurrent = shouldReloadOnOutputSwitch(state);
    const resumePositionMs = shouldReloadCurrent
      ? previousWasUpnp
        ? getUpnpOutputStatus().position
        : previousWasSqueezelite
          ? getSqueezeliteOutputStatus().position
          : toDisplayPositionMs(toMs(player.getPosition()))
      : 0;
    const shouldResumePlaying =
      state === "playing" &&
      store.get("player.pauseOnDeviceSwitch") !== true &&
      !isLocalDirectOutput(deviceId);
    const playbackGeneration = loadGeneration;
    const currentTrackId = shouldReloadCurrent ? (queue[index]?.track.id ?? null) : null;
    let previousResolved: ResolvedPlaybackSource | null = null;

    if (shouldReloadCurrent) {
      previousResolved = await resolvePlaybackSource(queue[index].track);
      const targetClient = getSqueezeliteClient(deviceId!);
      if (!targetClient) throw new Error(`Squeezelite 端点离线或未连接: ${deviceId}`);
      assertSqueezeliteTrackSupported(targetClient, queue[index], previousResolved);
      if (loadGeneration !== playbackGeneration || queue[index]?.track.id !== currentTrackId) {
        throw new Error("playback changed while preparing Squeezelite output switch");
      }
    }

    try {
      if (previousWasUpnp) {
        await stopUpnpOutputForSwitch();
        await releaseUpnpOutput();
      } else if (previousWasSqueezelite) {
        await stopSqueezeliteOutputForSwitch();
      } else if (shouldReloadCurrent) {
        player.stop();
      }

      selectSqueezeliteOutput(deviceId!);
      store.set("player.outputDevice", deviceId);
      publishCoreControlEvent({
        type: "deviceChanged",
        data: { defaultDevice: null },
      });

      if (previousResolved) {
        await reloadOutputTrack(previousResolved, resumePositionMs, shouldResumePlaying);
      }
    } catch (switchError) {
      try {
        if (previousWasSqueezelite && previousPreference) {
          selectSqueezeliteOutput(previousPreference);
          store.set("player.outputDevice", previousPreference);
        } else if (previousWasUpnp && previousPreference) {
          await releaseSqueezeliteOutput();
          selectUpnpOutput(previousPreference);
          store.set("player.outputDevice", previousPreference);
        } else {
          store.set("player.outputDevice", previousPreference ?? null);
          await releaseSqueezeliteOutput();
          await player.setOutputDevice(previousPreference ?? undefined);
        }
        if (previousResolved) {
          await reloadOutputTrack(previousResolved, resumePositionMs, state === "playing");
        }
      } catch (rollbackError) {
        playerLog.error(`[session] Squeezelite output rollback failed: ${String(rollbackError)}`);
      }
      throw switchError;
    } finally {
      scheduleNextPlaybackPreload();
    }
    return;
  }

  if (isUpnpOutput(previousPreference)) {
    const remote = getUpnpOutputStatus();
    const state = remote.state;
    const shouldReloadCurrent = shouldReloadOnOutputSwitch(state);
    const resumePositionMs = shouldReloadCurrent ? remote.position : 0;
    const shouldResumePlaying =
      state === "playing" &&
      store.get("player.pauseOnDeviceSwitch") !== true &&
      !isLocalDirectOutput(deviceId);
    const playbackGeneration = loadGeneration;
    const currentTrackId = shouldReloadCurrent ? (queue[index]?.track.id ?? null) : null;
    let previousResolved: ResolvedPlaybackSource | null = null;
    let targetResolved: ResolvedPlaybackSource | null = null;
    let managedDirectInput: string | null = null;

    if (shouldReloadCurrent) {
      ({ previousResolved, targetResolved, managedDirectInput } =
        await prepareNativeOutputSwitch(deviceId));
      assertOutputSwitchTrackUnchanged(
        playbackGeneration,
        currentTrackId,
        managedDirectInput,
        "native output",
      );
    }

    try {
      await stopUpnpOutputForSwitch();
      syncNativeAlsaModeForTarget(player, deviceId);
      await player.setOutputDevice(deviceId ?? undefined);
      store.set("player.outputDevice", deviceId);
      await releaseUpnpOutput();
      publishCoreControlEvent({
        type: "deviceChanged",
        data: { defaultDevice: null },
      });
      if (targetResolved) {
        await reloadOutputTrack(targetResolved, resumePositionMs, shouldResumePlaying);
      }
    } catch (switchError) {
      if (managedDirectInput) void discardDirectInput(managedDirectInput);
      try {
        selectUpnpOutput(previousPreference!);
        store.set("player.outputDevice", previousPreference);
        if (previousResolved) {
          await reloadOutputTrack(previousResolved, resumePositionMs, state === "playing");
        }
      } catch (rollbackError) {
        playerLog.error(`[session] UPnP output rollback failed: ${String(rollbackError)}`);
      }
      throw switchError;
    } finally {
      scheduleNextPlaybackPreload();
    }
    return;
  }

  if (isSqueezeliteOutput(previousPreference)) {
    const remote = getSqueezeliteOutputStatus();
    const state = remote.state;
    const shouldReloadCurrent = shouldReloadOnOutputSwitch(state);
    const resumePositionMs = shouldReloadCurrent ? remote.position : 0;
    const shouldResumePlaying =
      state === "playing" &&
      store.get("player.pauseOnDeviceSwitch") !== true &&
      !isLocalDirectOutput(deviceId);
    const playbackGeneration = loadGeneration;
    const currentTrackId = shouldReloadCurrent ? (queue[index]?.track.id ?? null) : null;
    let previousResolved: ResolvedPlaybackSource | null = null;
    let targetResolved: ResolvedPlaybackSource | null = null;
    let managedDirectInput: string | null = null;

    if (shouldReloadCurrent) {
      ({ previousResolved, targetResolved, managedDirectInput } =
        await prepareNativeOutputSwitch(deviceId));
      assertOutputSwitchTrackUnchanged(
        playbackGeneration,
        currentTrackId,
        managedDirectInput,
        "native output",
      );
    }

    try {
      await stopSqueezeliteOutputForSwitch();
      syncNativeAlsaModeForTarget(player, deviceId);
      await player.setOutputDevice(deviceId ?? undefined);
      store.set("player.outputDevice", deviceId);
      await releaseSqueezeliteOutput();
      publishCoreControlEvent({
        type: "deviceChanged",
        data: { defaultDevice: null },
      });
      if (targetResolved) {
        await reloadOutputTrack(targetResolved, resumePositionMs, shouldResumePlaying);
      }
    } catch (switchError) {
      if (managedDirectInput) void discardDirectInput(managedDirectInput);
      try {
        selectSqueezeliteOutput(previousPreference!);
        store.set("player.outputDevice", previousPreference);
        if (previousResolved) {
          await reloadOutputTrack(previousResolved, resumePositionMs, state === "playing");
        }
      } catch (rollbackError) {
        playerLog.error(`[session] Squeezelite output rollback failed: ${String(rollbackError)}`);
      }
      throw switchError;
    } finally {
      scheduleNextPlaybackPreload();
    }
    return;
  }

  const state = player.getStatus().state;
  const shouldReloadCurrent = shouldReloadOnOutputSwitch(state);
  const resumePositionMs = shouldReloadCurrent
    ? toDisplayPositionMs(toMs(player.getPosition()))
    : 0;
  const playbackGeneration = loadGeneration;
  const currentTrackId = shouldReloadCurrent ? (queue[index]?.track.id ?? null) : null;
  const shouldResumePlaying =
    state === "playing" &&
    store.get("player.pauseOnDeviceSwitch") !== true &&
    !isLocalDirectOutput(deviceId);

  let previousResolved: ResolvedPlaybackSource | null = null;
  let targetResolved: ResolvedPlaybackSource | null = null;
  let managedDirectInput: string | null = null;

  try {
    if (shouldReloadCurrent) {
      ({ previousResolved, targetResolved, managedDirectInput } =
        await prepareNativeOutputSwitch(deviceId));
      assertOutputSwitchTrackUnchanged(
        playbackGeneration,
        currentTrackId,
        managedDirectInput,
        "output",
      );
    }

    try {
      player.stop();
      syncNativeAlsaModeForTarget(player, deviceId);
      await player.setOutputDevice(deviceId ?? undefined);
    } catch (switchError) {
      if (managedDirectInput) void discardDirectInput(managedDirectInput);
      try {
        await player.setOutputDevice(previousPreference ?? undefined);
        if (previousResolved) {
          await reloadOutputTrack(previousResolved, resumePositionMs, state === "playing");
        }
      } catch (rollbackError) {
        playerLog.error(`[session] output rollback failed: ${String(rollbackError)}`);
      }
      throw switchError;
    }

    store.set("player.outputDevice", deviceId);
    publishCoreControlEvent({
      type: "deviceChanged",
      data: { defaultDevice: null },
    });

    if (targetResolved) {
      try {
        await reloadOutputTrack(targetResolved, resumePositionMs, shouldResumePlaying);
      } catch (loadError) {
        if (managedDirectInput) void discardDirectInput(managedDirectInput);
        throw loadError;
      }
    }
  } finally {
    scheduleNextPlaybackPreload();
  }
};

export const setAlsaPlaybackMode = async (requested: AlsaPlaybackMode): Promise<void> => {
  const targetMode = parseAlsaPlaybackMode(requested);
  const previousMode = store.get("player.alsaPlaybackMode");
  if (targetMode === previousMode) return;

  invalidatePlaybackPreload();
  const player = getPlayer();
  const selected = store.get("player.outputDevice");

  if (!selected || !isDirectAlsaHardwareOutput(selected)) {
    store.set("player.alsaPlaybackMode", targetMode);
    scheduleNextPlaybackPreload();
    return;
  }

  const state = player.getStatus().state as PlayerStatus["state"];
  const shouldReloadCurrent = shouldReloadOnOutputSwitch(state);
  const resumePositionMs = shouldReloadCurrent
    ? toDisplayPositionMs(toMs(player.getPosition()))
    : 0;
  const shouldResumePlaying = targetMode === "processed" && state === "playing";
  const playbackGeneration = loadGeneration;
  const currentTrackId = shouldReloadCurrent ? (queue[index]?.track.id ?? null) : null;

  let targetResolved: ResolvedPlaybackSource | null = null;
  let managedDirectInput: string | null = null;

  if (shouldReloadCurrent) {
    const item = queue[index];
    const resolved = await resolvePlaybackSource(item.track);

    if (targetMode === "processed" && isNativeDsdPlaybackSource(item.track, resolved.source)) {
      scheduleNextPlaybackPreload();
      throw new Error("Native DSD requires ALSA direct mode");
    }

    targetResolved = resolved;
    if (targetMode === "direct" && /^https?:\/\//i.test(resolved.source)) {
      ({ targetResolved, managedDirectInput } = await materializeSwitchTarget(resolved));
    }

    if (loadGeneration !== playbackGeneration || queue[index]?.track.id !== currentTrackId) {
      if (managedDirectInput) void discardDirectInput(managedDirectInput);
      scheduleNextPlaybackPreload();
      throw new Error("playback changed while preparing ALSA mode switch");
    }
  }

  try {
    player.stop();
    player.setAlsaPlaybackMode(targetMode);

    if (shouldReloadCurrent && targetResolved) {
      await loadIndex(index, false, {
        resolvedOverride: targetResolved,
        preserveListenBrainzSession: true,
      });
      if (resumePositionMs > 0) await seek(resumePositionMs);
      if (shouldResumePlaying) await play();
    }

    store.set("player.alsaPlaybackMode", targetMode);
    invalidatePlaybackPreload();
  } catch (switchError) {
    if (managedDirectInput) void discardDirectInput(managedDirectInput);
    try {
      player.stop();
      player.setAlsaPlaybackMode(previousMode);
    } catch (rollbackError) {
      playerLog.error(`[session] ALSA mode rollback failed: ${String(rollbackError)}`);
    }
    throw switchError;
  } finally {
    scheduleNextPlaybackPreload();
  }
};

export const getSelectedOutputDevice = (): string | null =>
  isUpnpOutput(store.get("player.outputDevice"))
    ? (getSelectedUpnpOutput() ?? store.get("player.outputDevice") ?? null)
    : isSqueezeliteOutput(store.get("player.outputDevice"))
      ? (getSelectedSqueezeliteOutput() ?? store.get("player.outputDevice") ?? null)
      : (getPlayer().getSelectedDeviceName() ?? null);

export const getPlaybackStatus = (): PlayerStatus => {
  const player = getPlayer();
  if (isUpnpSelected()) {
    const remote = getUpnpOutputStatus();
    const deviceId = getSelectedOutputDevice();
    return {
      state: remote.state,
      position: remote.position,
      duration: remote.duration,
      volume: 1,
      speed: 1,
      isFinished: remote.isFinished,
      output: buildUpnpOutputStatus(deviceId),
    };
  }
  if (isSqueezeliteSelected()) {
    const remote = getSqueezeliteOutputStatus();
    const deviceId = getSelectedOutputDevice();
    return {
      state: remote.state,
      position: remote.position,
      duration: remote.duration,
      volume: 1,
      speed: 1,
      isFinished: remote.isFinished,
      output: buildSqueezeliteOutputStatus(deviceId),
    };
  }
  const raw = player.getStatus();
  const controls = projectNativeEffectiveControls(player);
  return {
    state: raw.state as PlayerStatus["state"],
    position: toDisplayPositionMs(toMs(raw.position)),
    duration: toDisplayDurationMs(toMs(raw.duration)),
    volume: controls.volume,
    speed: controls.speed,
    isFinished: raw.isFinished,
    output: controls.output,
  };
};

export const isSampleProcessingAvailable = (): boolean =>
  getPlaybackStatus().output.sampleProcessingAvailable;

export const assertSampleProcessingAvailable = (): void => {
  if (!isSampleProcessingAvailable()) {
    throw new Error("processing_unavailable");
  }
};
