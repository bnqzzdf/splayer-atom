import type { AudioDevice, PlayerState } from "@shared/types/player";
import { scanUpnpRenderers, type UpnpRendererDescriptor } from "@main/atom/upnp/discovery";
import {
  getMediaInfo,
  getPositionInfo,
  getTransportInfo,
  pauseAvTransport,
  playAvTransport,
  seekAvTransport,
  setAvTransportUri,
  setNextAvTransportUri,
  stopAvTransport,
  supportsSetNextAvTransportUri,
} from "@main/atom/upnp/transport";
import {
  discardPreparedUpnpMedia,
  registerMediaFile,
  releaseMediaResource,
  shutdownUpnpMedia,
  type PreparedUpnpMedia,
  type UpnpMediaResource,
} from "@main/atom/upnp/media";

const POLL_INTERVAL_MS = 1000;
const NEAR_END_STALL_POLLS = 2;

export interface UpnpOutputStatus {
  state: PlayerState;
  position: number;
  duration: number;
  isFinished: boolean;
}

export interface UpnpOutputObservation {
  generation: number;
  status: UpnpOutputStatus;
  boundary?: number;
}

export interface UpnpEndTracker {
  seenPlaying: boolean;
  reachedNearEnd: boolean;
  lastPlayingPosition: number;
  stalledNearEndPolls: number;
}

export const createUpnpEndTracker = (): UpnpEndTracker => ({
  seenPlaying: false,
  reachedNearEnd: false,
  lastPlayingPosition: -1,
  stalledNearEndPolls: 0,
});

export const isNearUpnpEnd = (positionMs: number, durationMs: number): boolean => {
  if (durationMs <= 0 || positionMs <= 0) return false;
  const tolerance = Math.max(2000, Math.min(5000, Math.round(durationMs * 0.02)));
  return positionMs >= Math.max(0, durationMs - tolerance);
};

export const advanceUpnpEndTracker = (
  tracker: UpnpEndTracker,
  sample: {
    state: PlayerState;
    positionMs: number;
    durationMs: number;
    positionAvailable: boolean;
  },
): { tracker: UpnpEndTracker; isFinished: boolean } => {
  const { state, positionMs, durationMs, positionAvailable } = sample;
  if (state === "playing") {
    const next: UpnpEndTracker = { ...tracker, seenPlaying: true };
    if (!positionAvailable || durationMs <= 0) return { tracker: next, isFinished: false };
    if (tracker.reachedNearEnd && positionMs === 0) return { tracker: next, isFinished: true };
    if (isNearUpnpEnd(positionMs, durationMs)) {
      if (tracker.seenPlaying) next.reachedNearEnd = true;
      next.stalledNearEndPolls =
        tracker.lastPlayingPosition >= 0 && positionMs <= tracker.lastPlayingPosition
          ? tracker.stalledNearEndPolls + 1
          : 0;
    } else {
      next.reachedNearEnd = false;
      next.stalledNearEndPolls = 0;
    }
    next.lastPlayingPosition = positionMs;
    return { tracker: next, isFinished: next.stalledNearEndPolls >= NEAR_END_STALL_POLLS };
  }
  const next: UpnpEndTracker = {
    ...tracker,
    lastPlayingPosition: -1,
    stalledNearEndPolls: 0,
  };
  const isFinished =
    state === "stopped" &&
    tracker.seenPlaying &&
    (isNearUpnpEnd(positionMs, durationMs) || tracker.reachedNearEnd);
  return { tracker: next, isFinished };
};

interface UpnpLoadOptions {
  filePath: string;
  title: string;
  durationMs?: number;
  mime?: string;
  autoPlay?: boolean;
  deleteOnRelease?: boolean;
}

const descriptors = new Map<string, UpnpRendererDescriptor>();
const nextUriSupport = new WeakMap<UpnpRendererDescriptor, boolean>();
let selectedId: string | null = null;
let selectedDescriptor: UpnpRendererDescriptor | null = null;
let currentResource: UpnpMediaResource | null = null;
interface UpnpStagedTrack {
  renderer: UpnpRendererDescriptor;
  token: number;
  resource: UpnpMediaResource;
}
let stagedTrack: UpnpStagedTrack | null = null;
let generation = 0;
let positionEpoch = 0;
let endTracker: UpnpEndTracker = createUpnpEndTracker();
let status: UpnpOutputStatus = {
  state: "stopped",
  position: 0,
  duration: 0,
  isFinished: false,
};
let pollTimer: NodeJS.Timeout | null = null;
let refreshPending: Promise<void> | null = null;
let observer: ((observation: UpnpOutputObservation) => void) | null = null;
let commandChain: Promise<void> = Promise.resolve();

const runCommand = <T>(operation: () => Promise<T>): Promise<T> => {
  const result = commandChain.then(operation);
  commandChain = result.then(
    () => undefined,
    () => undefined,
  );
  return result;
};

const notifyObserver = (boundary?: number): void => {
  observer?.({ generation, status: { ...status }, boundary });
};

const mapTransportState = (value: string): PlayerState => {
  switch (value.toUpperCase()) {
    case "PLAYING":
      return "playing";
    case "PAUSED_PLAYBACK":
    case "PAUSED_RECORDING":
      return "paused";
    case "TRANSITIONING":
      return "loading";
    default:
      return "stopped";
  }
};

const stopPolling = (): void => {
  if (pollTimer) clearInterval(pollTimer);
  pollTimer = null;
};

const ensureDescriptor = async (): Promise<UpnpRendererDescriptor> => {
  if (!selectedId) throw new Error("未选择 UPnP Renderer");
  if (selectedDescriptor?.id === selectedId) return selectedDescriptor;
  const cached = descriptors.get(selectedId);
  if (cached) {
    selectedDescriptor = cached;
    return cached;
  }
  await scanUpnpDevices();
  const discovered = descriptors.get(selectedId);
  if (!discovered) throw new Error(`UPnP Renderer 不可用: ${selectedId}`);
  selectedDescriptor = discovered;
  return discovered;
};

const releaseStagedTrack = async (staged: UpnpStagedTrack): Promise<void> => {
  if (stagedTrack !== staged) return;
  stagedTrack = null;
  ++positionEpoch;
  await releaseMediaResource(staged.resource);
};

const clearStagedTrack = async (staged: UpnpStagedTrack): Promise<void> => {
  try {
    await setNextAvTransportUri(staged.renderer, null);
  } finally {
    const info = await getMediaInfo(staged.renderer).catch(() => null);
    if (info && info.nextUri !== staged.resource.url && info.currentUri !== staged.resource.url) {
      await releaseStagedTrack(staged);
    }
  }
};

const commitStagedTrack = (
  staged: UpnpStagedTrack,
  state: "playing" | "paused",
  position: Awaited<ReturnType<typeof getPositionInfo>>,
): void => {
  const previous = currentResource;
  currentResource = staged.resource;
  stagedTrack = null;
  ++generation;
  ++positionEpoch;
  endTracker = { ...createUpnpEndTracker(), seenPlaying: state === "playing" };
  const sameTrack = position.trackUri === staged.resource.url;
  status = {
    state,
    position: sameTrack ? position.positionMs : 0,
    duration: staged.resource.durationMs || (sameTrack ? position.durationMs : 0),
    isFinished: false,
  };
  notifyObserver(staged.token);
  void releaseMediaResource(previous);
};

const refreshStatus = async (): Promise<void> => {
  if (refreshPending) return refreshPending;
  refreshPending = (async () => {
    const refreshGeneration = generation;
    const refreshEpoch = positionEpoch;
    const staged = stagedTrack;
    const renderer = await ensureDescriptor();
    const transportState = await getTransportInfo(renderer);
    let positionAvailable = true;
    const position = await getPositionInfo(renderer).catch(() => {
      positionAvailable = false;
      return {
        positionMs: status.position,
        durationMs: status.duration,
        trackUri: "",
      };
    });
    let nextState = mapTransportState(transportState);
    const duration = position.durationMs || status.duration;
    const evaluated = advanceUpnpEndTracker(endTracker, {
      state: nextState,
      positionMs: position.positionMs,
      durationMs: duration,
      positionAvailable,
    });
    let isFinished = evaluated.isFinished;
    if (staged?.renderer === renderer) {
      const info =
        !position.trackUri || isFinished || nextState === "stopped"
          ? await getMediaInfo(renderer).catch(() => null)
          : null;
      const advanced = (info?.currentUri || position.trackUri) === staged.resource.url;
      if (advanced && nextState !== "playing") {
        nextState = mapTransportState(await getTransportInfo(renderer));
      }
      if (refreshGeneration !== generation || refreshEpoch !== positionEpoch) return;
      if (advanced && (nextState === "playing" || nextState === "paused")) {
        commitStagedTrack(staged, nextState, position);
        return;
      }
      if (advanced && nextState === "loading") return;
      // 已预排时，先确认仍停在旧资源，避免把下一首进度归零当作旧曲结束。
      isFinished =
        info !== null &&
        ((nextState === "stopped" && (isFinished || advanced)) ||
          (isFinished && info.nextUri !== staged.resource.url));
      if (advanced && !isFinished) return;
    }
    if (refreshGeneration !== generation || refreshEpoch !== positionEpoch) return;
    endTracker = evaluated.tracker;
    const observedPosition =
      (nextState === "stopped" || isFinished) && position.positionMs === 0 && status.position > 0
        ? status.position
        : position.positionMs;
    status = {
      state: nextState,
      position: observedPosition,
      duration,
      isFinished,
    };
    notifyObserver();
  })().finally(() => {
    refreshPending = null;
  });
  return refreshPending;
};

const startPolling = (): void => {
  if (pollTimer) return;
  pollTimer = setInterval(() => {
    void refreshStatus().catch(() => {});
  }, POLL_INTERVAL_MS);
  pollTimer.unref();
};

export const scanUpnpDevices = async (): Promise<AudioDevice[]> => {
  const found = await scanUpnpRenderers();
  for (const renderer of found) descriptors.set(renderer.id, renderer);
  return found.map((renderer) => ({
    id: renderer.id,
    name: renderer.name,
    isDefault: false,
  }));
};

export const selectUpnpOutput = (deviceId: string): void => {
  if (!deviceId.startsWith("upnp:")) throw new Error(`非法 UPnP output id: ${deviceId}`);
  selectedId = deviceId;
  selectedDescriptor = descriptors.get(deviceId) ?? null;
};

export const getSelectedUpnpOutput = (): string | null => selectedId;

export const prepareUpnpOutput = async (deviceId: string): Promise<void> => {
  if (!deviceId.startsWith("upnp:")) throw new Error(`非法 UPnP output id: ${deviceId}`);
  if (!descriptors.has(deviceId)) await scanUpnpDevices();
  if (!descriptors.has(deviceId)) throw new Error(`UPnP Renderer 不可用: ${deviceId}`);
};

export const setUpnpOutputObserver = (
  listener: ((observation: UpnpOutputObservation) => void) | null,
): void => {
  observer = listener;
};

export const canStageUpnpNext = async (): Promise<boolean> => {
  const renderer = selectedDescriptor;
  if (!renderer || !currentResource || status.isFinished) return false;
  if (status.state !== "playing" && status.state !== "paused") return false;
  const known = nextUriSupport.get(renderer);
  if (known !== undefined) return known;
  const supported = await supportsSetNextAvTransportUri(renderer);
  nextUriSupport.set(renderer, supported);
  return supported;
};

export const stageUpnpNext = (
  token: number,
  media: PreparedUpnpMedia,
  title: string,
  isCurrent: () => boolean,
): Promise<void> => {
  const currentGeneration = generation;
  const renderer = selectedDescriptor;
  return runCommand(async () => {
    let resource: UpnpMediaResource | null = null;
    let registeredForPlayback = false;
    try {
      if (!renderer || !isCurrent() || currentGeneration !== generation || status.isFinished)
        return;
      if (stagedTrack) await clearStagedTrack(stagedTrack);
      if (stagedTrack) return;
      resource = await registerMediaFile(media.filePath, {
        ...media,
        rendererHost: new URL(renderer.location).hostname,
        title,
      });
      if (!isCurrent() || currentGeneration !== generation || status.isFinished) return;
      const staged = { renderer, token, resource };
      stagedTrack = staged;
      registeredForPlayback = true;
      ++positionEpoch;
      try {
        await setNextAvTransportUri(renderer, staged.resource);
      } catch (error) {
        const info = await getMediaInfo(renderer).catch(() => null);
        if (info && info.nextUri !== resource.url && info.currentUri !== resource.url) {
          await releaseStagedTrack(staged);
        }
        throw error;
      }
    } finally {
      if (!resource) await discardPreparedUpnpMedia(media);
      else if (!registeredForPlayback) await releaseMediaResource(resource);
    }
  });
};

export const cancelUpnpNext = (token: number): Promise<void> =>
  runCommand(async () => {
    if (stagedTrack?.token === token) await clearStagedTrack(stagedTrack);
  });

export const loadUpnpFile = async (options: UpnpLoadOptions): Promise<void> => {
  const nextGeneration = ++generation;
  ++positionEpoch;
  endTracker = createUpnpEndTracker();
  stopPolling();
  status = {
    state: "loading",
    position: 0,
    duration: Math.max(0, options.durationMs ?? 0),
    isFinished: false,
  };
  notifyObserver();
  await runCommand(async () => {
    const renderer = await ensureDescriptor();
    if (stagedTrack) await clearStagedTrack(stagedTrack).catch(() => {});
    const rendererHost = new URL(renderer.location).hostname;
    const resource = await registerMediaFile(options.filePath, {
      rendererHost,
      title: options.title,
      durationMs: options.durationMs,
      mime: options.mime,
      deleteOnRelease: options.deleteOnRelease,
    });
    try {
      await setAvTransportUri(renderer, resource);
      if (nextGeneration !== generation) {
        await releaseMediaResource(resource);
        return;
      }
      const previous = currentResource;
      currentResource = resource;
      await releaseMediaResource(previous);
      if (stagedTrack) await clearStagedTrack(stagedTrack).catch(() => {});
      status = {
        state: "stopped",
        position: 0,
        duration: resource.durationMs,
        isFinished: false,
      };
      notifyObserver();
    } catch (error) {
      await releaseMediaResource(resource);
      throw error;
    }
  });
  if (options.autoPlay !== false && nextGeneration === generation) await playUpnpOutput();
};

export const playUpnpOutput = async (): Promise<void> => {
  await runCommand(async () => {
    const renderer = await ensureDescriptor();
    await playAvTransport(renderer);
  });
  startPolling();
  await refreshStatus().catch(() => {
    status = { ...status, state: "playing" };
    notifyObserver();
  });
};

export const pauseUpnpOutput = async (): Promise<void> => {
  ++positionEpoch;
  endTracker = {
    ...endTracker,
    lastPlayingPosition: -1,
    stalledNearEndPolls: 0,
  };
  await runCommand(async () => {
    const renderer = await ensureDescriptor();
    await pauseAvTransport(renderer);
  });
  await refreshStatus().catch(() => {
    status = { ...status, state: "paused" };
    notifyObserver();
  });
};

export const stopUpnpOutput = async (): Promise<void> => {
  ++generation;
  ++positionEpoch;
  endTracker = createUpnpEndTracker();
  stopPolling();
  try {
    await runCommand(async () => {
      const renderer = selectedId ? await ensureDescriptor() : null;
      try {
        if (renderer) await stopAvTransport(renderer);
      } finally {
        if (stagedTrack) await clearStagedTrack(stagedTrack).catch(() => {});
      }
    });
  } finally {
    const previous = currentResource;
    const next = stagedTrack;
    currentResource = null;
    status = { state: "stopped", position: 0, duration: 0, isFinished: false };
    notifyObserver();
    await Promise.all([releaseMediaResource(previous), next && releaseStagedTrack(next)]);
  }
};

const resetSeekEndTracker = (): void => {
  ++positionEpoch;
  endTracker = {
    ...endTracker,
    reachedNearEnd: false,
    lastPlayingPosition: -1,
    stalledNearEndPolls: 0,
  };
};

export const seekUpnpOutput = async (positionMs: number): Promise<void> => {
  const target = Math.max(0, positionMs);
  resetSeekEndTracker();
  await runCommand(async () => {
    const renderer = await ensureDescriptor();
    await seekAvTransport(renderer, target);
  });
  resetSeekEndTracker();
  status = { ...status, position: target, isFinished: false };
  notifyObserver();
};

export const getUpnpOutputStatus = (): UpnpOutputStatus => ({ ...status });

export const getCachedUpnpRenderers = (): Array<{
  id: string;
  name: string;
  avTransportService: string;
  hasConnectionManager: boolean;
}> =>
  [...descriptors.values()].map((renderer) => ({
    id: renderer.id,
    name: renderer.name,
    avTransportService: renderer.avTransport.serviceType,
    hasConnectionManager: Boolean(renderer.connectionManager),
  }));

export const releaseUpnpOutput = async (): Promise<void> => {
  ++generation;
  ++positionEpoch;
  endTracker = createUpnpEndTracker();
  stopPolling();
  await commandChain;
  const previous = currentResource;
  currentResource = null;
  selectedDescriptor = null;
  selectedId = null;
  status = { state: "stopped", position: 0, duration: 0, isFinished: false };
  notifyObserver();
  await releaseMediaResource(previous);
  if (stagedTrack) await releaseStagedTrack(stagedTrack);
  await shutdownUpnpMedia();
};
