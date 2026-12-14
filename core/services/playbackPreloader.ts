import type {
  PlaybackStageResult,
  MediaInfo,
  PlaybackQueueItem,
  TrackDetail,
} from "@shared/types/player";
import { discardDirectInput, materializeDirectInput } from "@main/atom/directInput";
import { toNativeSacdPlaybackSource } from "@main/atom/sacdInput";
import {
  cancelDirectPlaybackNext,
  cancelProcessedPlaybackNext,
  stageDirectPlaybackNext,
  stageProcessedPlaybackNext,
} from "@main/services/gapless";
import { store } from "@main/store";
import { playerLog } from "@main/utils/logger";
import { directCueSegmentFromTrack } from "@main/services/playerTimeline";
import {
  discardPreparedUpnpMedia,
  prepareUpnpPlaybackMedia,
  type PreparedUpnpMedia,
} from "@main/atom/upnp/media";
import { canStageUpnpNext, cancelUpnpNext, stageUpnpNext } from "@main/atom/upnp/output";
import {
  canStageSqueezeliteNext,
  cancelSqueezeliteNext,
  discardPreparedSqueezeliteMedia,
  prepareSqueezelitePlaybackMedia,
  stageSqueezeliteNext,
} from "@main/atom/squeezelite/output";
import type { PreparedSqueezeliteStream } from "@main/atom/squeezelite/stream";
import { isSqueezeliteOutput } from "@shared/utils/outputDevice";
import {
  resolvePlaybackSource,
  type ResolvedPlaybackSource,
} from "@main/services/playbackSourceResolver";
import { isAlsaProcessedOutput, isLocalDirectOutput } from "@main/services/alsaPlaybackMode";

interface PreparedPlaybackSource {
  key: string;
  queueIndex: number;
  item: PlaybackQueueItem;
  source: ResolvedPlaybackSource;
  directGeneration: number | null;
  directSource: string | null;
  directDetail?: PlaybackStageResult["detail"];
  directMediaInfo?: PlaybackStageResult["mediaInfo"];
  processedGeneration: number | null;
  processedSource: string | null;
  processedDetail?: TrackDetail;
  processedMediaInfo?: MediaInfo;
  upnpMedia?: PreparedUpnpMedia;
  upnpStage?: { token: number; media: PreparedUpnpMedia };
  squeezeliteMedia?: PreparedSqueezeliteStream;
  squeezeliteStage?: { token: number; stream: PreparedSqueezeliteStream };
}

export interface ConsumedPlaybackPreload {
  source: ResolvedPlaybackSource;
  upnpMedia?: PreparedUpnpMedia;
  squeezeliteMedia?: PreparedSqueezeliteStream;
}

export interface PreparedDirectPlaybackBoundary {
  queueIndex: number;
  item: PlaybackQueueItem;
  source: ResolvedPlaybackSource;
  directSource: string;
  directDetail?: PlaybackStageResult["detail"];
  directMediaInfo?: PlaybackStageResult["mediaInfo"];
}

export interface PreparedProcessedPlaybackBoundary {
  queueIndex: number;
  item: PlaybackQueueItem;
  source: ResolvedPlaybackSource;
  processedSource: string;
  processedDetail?: TrackDetail;
  processedMediaInfo?: MediaInfo;
}

let preloadToken = 0;
let pendingKey: string | null = null;
let prepared: PreparedPlaybackSource | null = null;
let nextDirectGeneration = 0;
let nextProcessedGeneration = 0;
let directStageChain: Promise<void> = Promise.resolve();

const shouldPrepareNextInput = (): boolean =>
  store.get("player.preloadNextTrack") === true ||
  isLocalDirectOutput(store.get("player.outputDevice")) ||
  store.get("player.outputDevice")?.startsWith("upnp:") === true ||
  isSqueezeliteOutput(store.get("player.outputDevice"));

const buildPreloadKey = (queueIndex: number, item: PlaybackQueueItem): string =>
  [
    queueIndex,
    item.track.id,
    item.track.source,
    item.track.serverId ?? "",
    item.track.originalId ?? "",
    item.track.path ?? "",
    item.track.cueAudioPath ?? "",
    item.track.cueStartFrame75 ?? "",
    item.track.cueEndFrame75 ?? "",
    item.track.cueStartMs ?? "",
    item.track.cueEndMs ?? "",
    store.get("player.songLevel"),
    store.get("player.allowTrialPlay"),
    store.get("player.outputDevice") ?? "",
    store.get("player.outputDevice")?.startsWith("upnp:") ? store.get("player.sacdUpnpFormat") : "",
    store.get("player.alsaPlaybackMode"),
  ].join("::");

const cancelDirectStageNow = (): void => {
  try {
    cancelDirectPlaybackNext();
  } catch (error) {
    playerLog.debug(`[session] Direct preload cancel skipped: ${String(error)}`);
  }
};

const cancelProcessedStageNow = (): void => {
  try {
    cancelProcessedPlaybackNext();
  } catch (error) {
    playerLog.debug(`[session] processed preload cancel skipped: ${String(error)}`);
  }
};

const queueDirectCleanup = (source: string | null, discardSource = true): void => {
  if (!discardSource || !source) return;
  directStageChain = directStageChain
    .then(async () => {
      await discardDirectInput(source);
    })
    .catch((error) =>
      playerLog.debug(`[session] Direct preload cleanup skipped: ${String(error)}`),
    );
};

const queueUpnpCleanup = (media: PreparedUpnpMedia | undefined): void => {
  if (!media) return;
  void discardPreparedUpnpMedia(media).catch((error) =>
    playerLog.debug(`[session] UPnP preload cleanup skipped: ${String(error)}`),
  );
};

const cancelUpnpStage = (token: number): void => {
  void cancelUpnpNext(token).catch((error) =>
    playerLog.warn(`[session] UPnP next cancellation failed: ${String(error)}`),
  );
};

const queueSqueezeliteCleanup = (stream: PreparedSqueezeliteStream | undefined): void => {
  if (!stream) return;
  void discardPreparedSqueezeliteMedia(stream).catch((error) =>
    playerLog.debug(`[session] Squeezelite preload cleanup skipped: ${String(error)}`),
  );
};

const cancelSqueezeliteStage = (token: number): void => {
  void cancelSqueezeliteNext(token).catch((error) =>
    playerLog.warn(`[session] Squeezelite next cancellation failed: ${String(error)}`),
  );
};

const clearPrepared = (cleanupOwned: boolean): void => {
  const directSource = prepared?.directSource ?? null;
  const processedSource = prepared?.processedSource ?? null;
  const upnpMedia = prepared?.upnpMedia;
  const upnpStage = prepared?.upnpStage;
  const squeezeliteMedia = prepared?.squeezeliteMedia;
  const squeezeliteStage = prepared?.squeezeliteStage;
  pendingKey = null;
  prepared = null;
  if (cleanupOwned) {
    cancelDirectStageNow();
    cancelProcessedStageNow();
    queueDirectCleanup(directSource);
    queueDirectCleanup(processedSource);
    queueUpnpCleanup(upnpMedia);
    if (upnpStage) cancelUpnpStage(upnpStage.token);
    queueSqueezeliteCleanup(squeezeliteMedia);
    if (squeezeliteStage) cancelSqueezeliteStage(squeezeliteStage.token);
  }
};

export const invalidatePlaybackPreload = (): void => {
  preloadToken++;
  clearPrepared(true);
};

export const waitForPlaybackPreloadIdle = (): Promise<void> => directStageChain;

const prepareDirectSource = async (
  token: number,
  track: PlaybackQueueItem["track"],
  resolved: ResolvedPlaybackSource,
): Promise<{ source: ResolvedPlaybackSource; directSource: string } | null> => {
  if (!isLocalDirectOutput(store.get("player.outputDevice"))) return null;

  let directSource =
    toNativeSacdPlaybackSource(resolved.source, track.track, track.duration) ?? resolved.source;
  let preparedSource = resolved;
  if (/^https?:\/\//i.test(directSource)) {
    const cached = resolved.cacheAfterLoad ? await resolved.cacheAfterLoad() : null;
    if (token !== preloadToken) return null;
    directSource = cached ?? (await materializeDirectInput(directSource));
    if (token !== preloadToken) {
      await discardDirectInput(directSource);
      return null;
    }
    preparedSource = {
      ...resolved,
      source: directSource,
      provider: cached ? "cache" : resolved.provider,
      cacheAfterLoad: undefined,
    };
  }

  return { source: preparedSource, directSource };
};

const stageDirectSource = async (
  token: number,
  track: PlaybackQueueItem["track"],
  directSource: string,
): Promise<{
  generation: number;
  detail?: PlaybackStageResult["detail"];
  mediaInfo?: PlaybackStageResult["mediaInfo"];
} | null> => {
  nextDirectGeneration = (nextDirectGeneration % 0xffff_ffff) + 1;
  const generation = nextDirectGeneration;
  const operation = directStageChain.then(async (): Promise<PlaybackStageResult | null> => {
    if (token !== preloadToken) return null;
    cancelDirectStageNow();
    if (token !== preloadToken) return null;
    const segment = directCueSegmentFromTrack(track);
    if (track.cueStartMs != null && track.cueEndMs != null && !segment) {
      playerLog.warn(
        `[session] Direct CUE preload skipped: missing canonical 75fps boundary track=${track.id}`,
      );
      return null;
    }
    const result = await stageDirectPlaybackNext(
      directSource,
      track.duration ?? 0,
      generation,
      segment?.startFrame75,
      segment?.endFrame75,
    );
    if (token !== preloadToken && result.staged) {
      cancelDirectStageNow();
      return null;
    }
    return result;
  });
  directStageChain = operation.then(
    () => undefined,
    () => undefined,
  );
  const result = await operation;

  if (token !== preloadToken || !result?.staged) return null;
  return { generation, detail: result.detail, mediaInfo: result.mediaInfo };
};

const canStageProcessed = (
  track: PlaybackQueueItem["track"],
  resolved: ResolvedPlaybackSource,
): boolean => {
  if (store.get("player.preloadNextTrack") !== true) return false;
  if (!isAlsaProcessedOutput(store.get("player.outputDevice"))) return false;
  if (
    track.cueStartFrame75 != null ||
    track.cueEndFrame75 != null ||
    track.cueStartMs != null ||
    track.cueEndMs != null ||
    track.cueAudioPath != null
  ) {
    return false;
  }
  if (toNativeSacdPlaybackSource(resolved.source, track.track, track.duration) != null)
    return false;
  return true;
};

const prepareProcessedSource = async (
  token: number,
  resolved: ResolvedPlaybackSource,
): Promise<{ source: ResolvedPlaybackSource; processedSource: string }> => {
  if (!/^https?:\/\//i.test(resolved.source)) {
    return { source: resolved, processedSource: resolved.source };
  }

  const cached = resolved.cacheAfterLoad ? await resolved.cacheAfterLoad() : null;
  if (token !== preloadToken) {
    return { source: resolved, processedSource: resolved.source };
  }
  const processedSource = cached ?? (await materializeDirectInput(resolved.source));
  if (token !== preloadToken) {
    if (!cached) await discardDirectInput(processedSource);
    return { source: resolved, processedSource: resolved.source };
  }
  return {
    source: {
      ...resolved,
      source: processedSource,
      provider: cached ? "cache" : resolved.provider,
      cacheAfterLoad: undefined,
    },
    processedSource,
  };
};

const stageProcessedSource = async (
  token: number,
  track: PlaybackQueueItem["track"],
  resolved: ResolvedPlaybackSource,
): Promise<{
  generation: number;
  source: ResolvedPlaybackSource;
  processedSource: string;
  detail?: TrackDetail;
  mediaInfo?: MediaInfo;
} | null> => {
  if (!canStageProcessed(track, resolved)) return null;
  nextProcessedGeneration = (nextProcessedGeneration % 0xffff_ffff) + 1;
  const generation = nextProcessedGeneration;
  if (token !== preloadToken) return null;
  cancelProcessedStageNow();
  if (token !== preloadToken) return null;
  const prepared = await prepareProcessedSource(token, resolved);
  if (token !== preloadToken) {
    queueDirectCleanup(prepared.processedSource);
    return null;
  }
  let result: Awaited<ReturnType<typeof stageProcessedPlaybackNext>>;
  try {
    result = await stageProcessedPlaybackNext(prepared.processedSource, generation);
  } catch (error) {
    queueDirectCleanup(prepared.processedSource);
    throw error;
  }
  if (token !== preloadToken && result.staged) {
    cancelProcessedStageNow();
    queueDirectCleanup(prepared.processedSource);
    return null;
  }
  if (token !== preloadToken || !result?.staged) {
    queueDirectCleanup(prepared.processedSource);
    return null;
  }
  return {
    generation,
    source: prepared.source,
    processedSource: prepared.processedSource,
    detail: result.detail,
    mediaInfo: result.mediaInfo,
  };
};

export const schedulePlaybackPreload = (queueIndex: number, item: PlaybackQueueItem): void => {
  if (!shouldPrepareNextInput()) {
    invalidatePlaybackPreload();
    return;
  }

  const key = buildPreloadKey(queueIndex, item);
  if (prepared?.key === key || pendingKey === key) return;

  invalidatePlaybackPreload();
  const token = ++preloadToken;
  pendingKey = key;

  void (async () => {
    try {
      const upnp = store.get("player.outputDevice")?.startsWith("upnp:") === true;
      const stageUpnp = upnp && (await canStageUpnpNext().catch(() => false));
      const squeezelite = isSqueezeliteOutput(store.get("player.outputDevice"));
      const stageSqueezelite = squeezelite && canStageSqueezeliteNext();
      if (token !== preloadToken) return;
      if (upnp && !stageUpnp && store.get("player.preloadNextTrack") !== true) {
        pendingKey = null;
        return;
      }
      if (squeezelite && !stageSqueezelite && store.get("player.preloadNextTrack") !== true) {
        pendingKey = null;
        return;
      }
      let source = await resolvePlaybackSource(item.track);
      if (token !== preloadToken || buildPreloadKey(queueIndex, item) !== key) return;

      let directGeneration: number | null = null;
      let directSource: string | null = null;
      let directDetail: PlaybackStageResult["detail"] | undefined;
      let directMediaInfo: PlaybackStageResult["mediaInfo"] | undefined;
      let processedGeneration: number | null = null;
      let processedSource: string | null = null;
      let processedDetail: TrackDetail | undefined;
      let processedMediaInfo: MediaInfo | undefined;
      let upnpMedia: PreparedUpnpMedia | undefined;
      let squeezeliteMedia: PreparedSqueezeliteStream | undefined;
      const directPrepared = await prepareDirectSource(token, item.track, source);
      if (token !== preloadToken || buildPreloadKey(queueIndex, item) !== key) {
        if (directPrepared?.directSource) queueDirectCleanup(directPrepared.directSource);
        return;
      }
      if (directPrepared) {
        source = directPrepared.source;
        directSource = directPrepared.directSource;
        let staged: Awaited<ReturnType<typeof stageDirectSource>>;
        try {
          staged = await stageDirectSource(token, item.track, directSource);
        } catch (error) {
          await discardDirectInput(directSource);
          throw error;
        }
        if (token !== preloadToken || buildPreloadKey(queueIndex, item) !== key) {
          if (staged) cancelDirectStageNow();
          await discardDirectInput(directSource);
          return;
        }
        if (staged) {
          directGeneration = staged.generation;
          directDetail = staged.detail;
          directMediaInfo = staged.mediaInfo;
        }
      } else if (upnp) {
        try {
          upnpMedia = await prepareUpnpPlaybackMedia(item, source);
        } catch (error) {
          if (token === preloadToken) {
            playerLog.debug(`[session] UPnP media preload skipped: ${String(error)}`);
          }
        }
        if (token !== preloadToken || buildPreloadKey(queueIndex, item) !== key) {
          await discardPreparedUpnpMedia(upnpMedia ?? null);
          return;
        }
      } else if (squeezelite) {
        try {
          squeezeliteMedia = await prepareSqueezelitePlaybackMedia(item, source);
        } catch (error) {
          if (token === preloadToken) {
            playerLog.debug(`[session] Squeezelite media preload skipped: ${String(error)}`);
          }
        }
        if (token !== preloadToken || buildPreloadKey(queueIndex, item) !== key) {
          await discardPreparedSqueezeliteMedia(squeezeliteMedia ?? null);
          return;
        }
      } else {
        try {
          const staged = await stageProcessedSource(token, item.track, source);
          if (staged) {
            processedGeneration = staged.generation;
            source = staged.source;
            processedSource = staged.processedSource;
            processedDetail = staged.detail;
            processedMediaInfo = staged.mediaInfo;
          }
        } catch (error) {
          if (token === preloadToken) {
            playerLog.debug(`[session] processed gapless staging skipped: ${String(error)}`);
          }
        }
        if (token !== preloadToken || buildPreloadKey(queueIndex, item) !== key) {
          cancelProcessedStageNow();
          queueDirectCleanup(processedSource);
          return;
        }
      }

      pendingKey = null;
      prepared = {
        key,
        queueIndex,
        item: { ...item, track: { ...item.track } },
        source,
        directGeneration,
        directSource,
        directDetail,
        directMediaInfo,
        processedGeneration,
        processedSource,
        processedDetail,
        processedMediaInfo,
        upnpMedia: stageUpnp ? undefined : upnpMedia,
        upnpStage: stageUpnp && upnpMedia ? { token, media: upnpMedia } : undefined,
        squeezeliteMedia: stageSqueezelite ? undefined : squeezeliteMedia,
        squeezeliteStage:
          stageSqueezelite && squeezeliteMedia ? { token, stream: squeezeliteMedia } : undefined,
      };
      if (stageUpnp && upnpMedia) {
        await stageUpnpNext(
          token,
          upnpMedia,
          item.track.title || upnpMedia.filePath.split("/").pop() || upnpMedia.filePath,
          () => token === preloadToken && buildPreloadKey(queueIndex, item) === key,
        ).catch((error) => playerLog.warn(`[session] UPnP next staging failed: ${String(error)}`));
        return;
      }
      if (stageSqueezelite && squeezeliteMedia) {
        await stageSqueezeliteNext(
          token,
          item,
          source,
          squeezeliteMedia,
          () => token === preloadToken && buildPreloadKey(queueIndex, item) === key,
        ).catch((error) =>
          playerLog.warn(`[session] Squeezelite next staging failed: ${String(error)}`),
        );
        return;
      }
      playerLog.debug(
        directGeneration !== null
          ? `[session] preloaded Direct next: ${item.track.title} generation=${directGeneration}`
          : processedGeneration !== null
            ? `[session] preloaded processed next: ${item.track.title} generation=${processedGeneration}`
            : upnpMedia
              ? `[session] preloaded UPnP media: ${item.track.title}`
              : `[session] preloaded source: ${item.track.title}`,
      );
    } catch (error) {
      if (token !== preloadToken) return;
      clearPrepared(true);
      playerLog.debug(`[session] source preload skipped: ${String(error)}`);
    }
  })();
};

export const consumePlaybackPreload = (
  queueIndex: number,
  item: PlaybackQueueItem,
): ConsumedPlaybackPreload | null => {
  if (!shouldPrepareNextInput()) {
    invalidatePlaybackPreload();
    return null;
  }
  if (!prepared) return null;
  const key = buildPreloadKey(queueIndex, item);
  if (prepared.key !== key) {
    invalidatePlaybackPreload();
    return null;
  }
  const result: ConsumedPlaybackPreload = {
    source: prepared.source,
    upnpMedia: prepared.upnpMedia,
    squeezeliteMedia: prepared.squeezeliteMedia,
  };
  preloadToken++;
  if (prepared.upnpStage) cancelUpnpStage(prepared.upnpStage.token);
  if (prepared.squeezeliteStage) cancelSqueezeliteStage(prepared.squeezeliteStage.token);
  cancelDirectStageNow();
  cancelProcessedStageNow();
  clearPrepared(false);
  return result;
};

export const consumeUpnpPlaybackBoundary = (token: number, queue: readonly PlaybackQueueItem[]) => {
  if (!prepared || prepared.upnpStage?.token !== token) return null;
  const { queueIndex, key, source, upnpStage } = prepared;
  const item = queue[queueIndex];
  if (!item || buildPreloadKey(queueIndex, item) !== key) {
    invalidatePlaybackPreload();
    return null;
  }
  preloadToken++;
  clearPrepared(false);
  return { queueIndex, item, source, media: upnpStage.media };
};

export const consumeSqueezelitePlaybackBoundary = (
  token: number,
  queue: readonly PlaybackQueueItem[],
) => {
  if (!prepared || prepared.squeezeliteStage?.token !== token) return null;
  const { queueIndex, key, source, squeezeliteStage } = prepared;
  const item = queue[queueIndex];
  if (!item || buildPreloadKey(queueIndex, item) !== key) {
    invalidatePlaybackPreload();
    return null;
  }
  preloadToken++;
  clearPrepared(false);
  return { queueIndex, item, source, stream: squeezeliteStage.stream };
};

export const consumeDirectPlaybackBoundary = (
  generation: number,
  queue: readonly PlaybackQueueItem[],
): PreparedDirectPlaybackBoundary | null => {
  if (!prepared || prepared.directGeneration !== generation || !prepared.directSource) return null;
  const current = queue[prepared.queueIndex];
  if (!current || buildPreloadKey(prepared.queueIndex, current) !== prepared.key) {
    invalidatePlaybackPreload();
    return null;
  }

  const result: PreparedDirectPlaybackBoundary = {
    queueIndex: prepared.queueIndex,
    item: prepared.item,
    source: prepared.source,
    directSource: prepared.directSource,
    directDetail: prepared.directDetail,
    directMediaInfo: prepared.directMediaInfo,
  };
  preloadToken++;
  clearPrepared(false);
  return result;
};

export const consumeProcessedPlaybackBoundary = (
  generation: number,
  queue: readonly PlaybackQueueItem[],
): PreparedProcessedPlaybackBoundary | null => {
  if (!prepared || prepared.processedGeneration !== generation || !prepared.processedSource) {
    return null;
  }
  const current = queue[prepared.queueIndex];
  if (!current || buildPreloadKey(prepared.queueIndex, current) !== prepared.key) {
    invalidatePlaybackPreload();
    return null;
  }
  const result: PreparedProcessedPlaybackBoundary = {
    queueIndex: prepared.queueIndex,
    item: prepared.item,
    source: prepared.source,
    processedSource: prepared.processedSource,
    processedDetail: prepared.processedDetail,
    processedMediaInfo: prepared.processedMediaInfo,
  };
  preloadToken++;
  clearPrepared(false);
  return result;
};
