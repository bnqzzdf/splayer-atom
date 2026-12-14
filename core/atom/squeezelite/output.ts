import type { ResolvedPlaybackSource } from "@main/services/playbackSourceResolver";
import { playerLog } from "@main/utils/logger";
import type {
  AudioDevice,
  AudioQuality,
  PlaybackQueueItem,
  PlayerOutputPath,
  PlayerState,
} from "@shared/types/player";
import { encodeStrmFrame, encodeUnityAudgFrame } from "./protocol";
import {
  getSqueezeliteClient,
  listSqueezeliteDevices,
  setSqueezeliteClientEventListener,
  type SqueezeliteClient,
  type SqueezeliteClientEvent,
} from "./server";
import {
  prepareSqueezeliteStream,
  shutdownSqueezeliteStreams,
  type PreparedSqueezeliteStream,
} from "./stream";

export interface SqueezeliteOutputStatus {
  state: PlayerState;
  position: number;
  duration: number;
  isFinished: boolean;
  outputPath: PlayerOutputPath;
}

export interface SqueezeliteOutputObservation {
  generation: number;
  status: SqueezeliteOutputStatus;
  boundary?: number;
}

interface ActiveSqueezeliteTrack {
  clientId: string;
  item: PlaybackQueueItem;
  resolved: ResolvedPlaybackSource;
  stream: PreparedSqueezeliteStream;
  loadedSent: boolean;
  awaitingStart: boolean;
  seekOffsetMs: number;
}

interface StagedSqueezeliteNext {
  clientId: string;
  token: number;
  item: PlaybackQueueItem;
  resolved: ResolvedPlaybackSource;
  stream: PreparedSqueezeliteStream;
  sent: boolean;
}

let selectedId: string | null = null;
let generation = 0;
let currentTrack: ActiveSqueezeliteTrack | null = null;
let stagedNext: StagedSqueezeliteNext | null = null;
let status: SqueezeliteOutputStatus = {
  state: "stopped",
  position: 0,
  duration: 0,
  isFinished: false,
  outputPath: null,
};
let observer: ((observation: SqueezeliteOutputObservation) => void) | null = null;
let commandChain: Promise<void> = Promise.resolve();
let listenerInstalled = false;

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

const ensureClient = (deviceId = selectedId): SqueezeliteClient => {
  if (!deviceId) throw new Error("未选择 Squeezelite 输出设备");
  const client = getSqueezeliteClient(deviceId);
  if (!client) throw new Error(`Squeezelite 端点离线或未连接: ${deviceId}`);
  return client;
};

const closeStreamBestEffort = async (
  stream: PreparedSqueezeliteStream | null | undefined,
): Promise<void> => {
  if (!stream) return;
  try {
    await stream.close();
  } catch (error) {
    playerLog.debug(`[squeezelite] stream close skipped: ${String(error)}`);
  }
};

const sendStartStream = (client: SqueezeliteClient, stream: PreparedSqueezeliteStream): void => {
  client.sendFrame(encodeUnityAudgFrame());
  client.sendFrame(
    encodeStrmFrame({
      command: "s",
      autostart: "1",
      format: stream.strm.format,
      pcmSampleSize: stream.strm.pcmSampleSize,
      pcmSampleRate: stream.strm.pcmSampleRate,
      pcmChannels: stream.strm.pcmChannels,
      pcmEndianness: stream.strm.pcmEndianness,
      threshold: stream.strm.threshold,
      serverPort: stream.serverPort,
      serverIp: 0,
      requestPath: stream.urlPath,
    }),
  );
};

const handleClientEvent = (event: SqueezeliteClientEvent): void => {
  if (!selectedId) return;
  if (event.type === "disconnected") {
    if (event.clientId !== selectedId) return;
    const prevCurrent = currentTrack;
    const prevStaged = stagedNext;
    currentTrack = null;
    stagedNext = null;
    ++generation;
    status = {
      state: "stopped",
      position: status.position,
      duration: status.duration,
      isFinished: false,
      outputPath: status.outputPath,
    };
    notifyObserver();
    void closeStreamBestEffort(prevCurrent?.stream);
    void closeStreamBestEffort(prevStaged?.stream);
    return;
  }

  const { client, stat } = event;
  if (client.id !== selectedId || !currentTrack || currentTrack.clientId !== client.id) return;

  switch (stat.eventCode) {
    case "STMd": {
      if (currentTrack.awaitingStart) return;
      if (stagedNext && !stagedNext.sent && stagedNext.clientId === client.id) {
        stagedNext.sent = true;
        sendStartStream(client, stagedNext.stream);
      }
      break;
    }
    case "STMs": {
      if (stagedNext && stagedNext.sent && stagedNext.clientId === client.id) {
        const committed = stagedNext;
        const previous = currentTrack;
        stagedNext = null;
        ++generation;
        currentTrack = {
          clientId: client.id,
          item: committed.item,
          resolved: committed.resolved,
          stream: committed.stream,
          loadedSent: true,
          awaitingStart: false,
          seekOffsetMs: committed.stream.startOffsetMs,
        };
        status = {
          state: "playing",
          position: committed.stream.startOffsetMs + stat.elapsedMilliseconds,
          duration: committed.stream.durationMs,
          isFinished: false,
          outputPath: committed.stream.outputPath,
        };
        notifyObserver(committed.token);
        void closeStreamBestEffort(previous.stream);
        return;
      }
      if (!currentTrack.loadedSent) return;
      currentTrack.awaitingStart = false;
      status = {
        ...status,
        state: "playing",
        position: currentTrack.seekOffsetMs + stat.elapsedMilliseconds,
        isFinished: false,
      };
      notifyObserver();
      break;
    }
    case "STMt": {
      if (!currentTrack.loadedSent || currentTrack.awaitingStart) return;
      if (status.state === "paused") return;
      status = {
        ...status,
        position: currentTrack.seekOffsetMs + stat.elapsedMilliseconds,
      };
      notifyObserver();
      break;
    }
    case "STMp": {
      if (!currentTrack.loadedSent || currentTrack.awaitingStart) return;
      status = {
        ...status,
        state: "paused",
        position: currentTrack.seekOffsetMs + stat.elapsedMilliseconds,
      };
      notifyObserver();
      break;
    }
    case "STMr": {
      if (!currentTrack.loadedSent || currentTrack.awaitingStart) return;
      status = {
        ...status,
        state: "playing",
        position: currentTrack.seekOffsetMs + stat.elapsedMilliseconds,
        isFinished: false,
      };
      notifyObserver();
      break;
    }
    case "STMu": {
      if (!currentTrack.loadedSent || currentTrack.awaitingStart) return;
      if (stagedNext?.sent) return;
      status = {
        ...status,
        state: "stopped",
        position: status.duration > 0 ? status.duration : status.position,
        isFinished: true,
      };
      notifyObserver();
      break;
    }
    case "STMn": {
      if (!currentTrack.loadedSent) return;
      playerLog.warn(
        `[squeezelite] endpoint decoder error (${client.name}, code=${stat.errorCode})`,
      );
      const failedStream = currentTrack.stream;
      currentTrack.loadedSent = false;
      currentTrack.awaitingStart = false;
      status = {
        ...status,
        state: "stopped",
        isFinished: false,
      };
      notifyObserver();
      void closeStreamBestEffort(failedStream);
      break;
    }
  }
};

const ensureClientListener = (): void => {
  if (listenerInstalled) return;
  listenerInstalled = true;
  setSqueezeliteClientEventListener(handleClientEvent);
};

export const scanSqueezeliteDevices = async (): Promise<AudioDevice[]> => listSqueezeliteDevices();

export const selectSqueezeliteOutput = (deviceId: string): void => {
  if (!deviceId.startsWith("squeezelite:")) {
    throw new Error(`非法 Squeezelite output id: ${deviceId}`);
  }
  ensureClientListener();
  selectedId = deviceId;
};

export const getSelectedSqueezeliteOutput = (): string | null => selectedId;

export const prepareSqueezeliteOutput = async (deviceId: string): Promise<void> => {
  if (!deviceId.startsWith("squeezelite:")) {
    throw new Error(`非法 Squeezelite output id: ${deviceId}`);
  }
  ensureClientListener();
  ensureClient(deviceId);
};

export const setSqueezeliteOutputObserver = (
  listener: ((observation: SqueezeliteOutputObservation) => void) | null,
): void => {
  observer = listener;
  if (listener) ensureClientListener();
};

export const canStageSqueezeliteNext = (): boolean => {
  if (!selectedId || !currentTrack || status.isFinished) return false;
  if (status.state !== "playing" && status.state !== "paused") return false;
  return getSqueezeliteClient(selectedId) !== null;
};

export const prepareSqueezelitePlaybackMedia = async (
  item: PlaybackQueueItem,
  resolved: ResolvedPlaybackSource,
): Promise<PreparedSqueezeliteStream> => {
  const client = ensureClient();
  return prepareSqueezeliteStream(client, item, resolved, 0);
};

export const discardPreparedSqueezeliteMedia = async (
  stream: PreparedSqueezeliteStream | null | undefined,
): Promise<void> => {
  await closeStreamBestEffort(stream);
};

export const stageSqueezeliteNext = (
  token: number,
  item: PlaybackQueueItem,
  resolved: ResolvedPlaybackSource,
  stream: PreparedSqueezeliteStream,
  isCurrent: () => boolean,
): Promise<void> => {
  const expectedGeneration = generation;
  const targetClientId = selectedId;
  return runCommand(async () => {
    if (
      !targetClientId ||
      !isCurrent() ||
      expectedGeneration !== generation ||
      status.isFinished ||
      !currentTrack ||
      currentTrack.clientId !== targetClientId
    ) {
      await closeStreamBestEffort(stream);
      return;
    }
    const previous = stagedNext;
    stagedNext = {
      clientId: targetClientId,
      token,
      item,
      resolved,
      stream,
      sent: false,
    };
    if (previous && previous.stream !== stream) {
      await closeStreamBestEffort(previous.stream);
    }
  });
};

export const cancelSqueezeliteNext = (token: number): Promise<void> =>
  runCommand(async () => {
    if (stagedNext?.token !== token) return;
    const previous = stagedNext;
    stagedNext = null;
    await closeStreamBestEffort(previous.stream);
  });

export interface SqueezeliteLoadOptions {
  item: PlaybackQueueItem;
  resolved: ResolvedPlaybackSource;
  preparedStream?: PreparedSqueezeliteStream;
  autoPlay?: boolean;
}

export const loadSqueezeliteTrack = async (
  options: SqueezeliteLoadOptions,
): Promise<{ durationMs: number; quality?: AudioQuality; materializedPath?: string }> => {
  const expectedGeneration = ++generation;
  status = {
    state: "loading",
    position: 0,
    duration: Math.max(0, options.item.track.duration || 0),
    isFinished: false,
    outputPath: null,
  };
  notifyObserver();

  let loadedMeta: { durationMs: number; quality?: AudioQuality; materializedPath?: string } = {
    durationMs: status.duration,
    quality: options.item.track.quality,
  };

  await runCommand(async () => {
    const client = ensureClient();
    const prevCurrent = currentTrack;
    const prevStaged = stagedNext;
    currentTrack = null;
    stagedNext = null;
    client.sendFrame(encodeStrmFrame({ command: "q" }));
    await closeStreamBestEffort(prevCurrent?.stream);
    await closeStreamBestEffort(prevStaged?.stream);

    if (expectedGeneration !== generation) {
      await closeStreamBestEffort(options.preparedStream);
      return;
    }

    const stream =
      options.preparedStream ??
      (await prepareSqueezeliteStream(client, options.item, options.resolved, 0));

    if (expectedGeneration !== generation) {
      await closeStreamBestEffort(stream);
      return;
    }

    currentTrack = {
      clientId: client.id,
      item: options.item,
      resolved: options.resolved,
      stream,
      loadedSent: false,
      awaitingStart: false,
      seekOffsetMs: stream.startOffsetMs,
    };
    loadedMeta = {
      durationMs: Math.max(options.item.track.duration || 0, stream.durationMs),
      quality: stream.quality ?? options.item.track.quality,
      ...(stream.materializedPath ? { materializedPath: stream.materializedPath } : {}),
    };
    status = {
      state: "stopped",
      position: stream.startOffsetMs,
      duration: loadedMeta.durationMs,
      isFinished: false,
      outputPath: stream.outputPath,
    };
    notifyObserver();
  });

  if (options.autoPlay !== false && expectedGeneration === generation && currentTrack) {
    await playSqueezeliteOutput();
  }
  return loadedMeta;
};

export const playSqueezeliteOutput = async (): Promise<void> => {
  await runCommand(async () => {
    const client = ensureClient();
    if (!currentTrack || currentTrack.clientId !== client.id) return;
    if (!currentTrack.loadedSent) {
      currentTrack.loadedSent = true;
      currentTrack.awaitingStart = true;
      client.sendFrame(encodeStrmFrame({ command: "q" }));
      sendStartStream(client, currentTrack.stream);
      status = {
        ...status,
        state: "playing",
        isFinished: false,
      };
      notifyObserver();
      return;
    }
    if (status.state === "paused") {
      client.sendFrame(encodeStrmFrame({ command: "u" }));
      status = { ...status, state: "playing", isFinished: false };
      notifyObserver();
    }
  });
};

export const pauseSqueezeliteOutput = async (): Promise<void> => {
  await runCommand(async () => {
    const client = ensureClient();
    if (!currentTrack || !currentTrack.loadedSent) return;
    client.sendFrame(encodeStrmFrame({ command: "p" }));
    status = { ...status, state: "paused" };
    notifyObserver();
  });
};

export const stopSqueezeliteOutput = async (): Promise<void> => {
  ++generation;
  const streamsToClose: PreparedSqueezeliteStream[] = [];
  try {
    await runCommand(async () => {
      if (currentTrack) streamsToClose.push(currentTrack.stream);
      if (stagedNext) streamsToClose.push(stagedNext.stream);
      currentTrack = null;
      stagedNext = null;
      const client = selectedId ? getSqueezeliteClient(selectedId) : null;
      if (client) client.sendFrame(encodeStrmFrame({ command: "q" }));
    });
  } finally {
    if (currentTrack) streamsToClose.push(currentTrack.stream);
    if (stagedNext) streamsToClose.push(stagedNext.stream);
    currentTrack = null;
    stagedNext = null;
    status = {
      state: "stopped",
      position: 0,
      duration: 0,
      isFinished: false,
      outputPath: null,
    };
    notifyObserver();
    await Promise.all(streamsToClose.map((stream) => closeStreamBestEffort(stream)));
  }
};

export const seekSqueezeliteOutput = async (positionMs: number): Promise<void> => {
  const target = Math.max(0, Math.round(positionMs));
  await runCommand(async () => {
    const client = ensureClient();
    const active = currentTrack;
    if (!active || active.clientId !== client.id) return;
    const shouldPlay = active.loadedSent && status.state === "playing";
    const previousState = status.state;
    const prevStaged = stagedNext;
    stagedNext = null;
    client.sendFrame(encodeStrmFrame({ command: "q" }));
    await closeStreamBestEffort(prevStaged?.stream);

    const oldStream = active.stream;
    const nextStream = await prepareSqueezeliteStream(client, active.item, active.resolved, target);
    await closeStreamBestEffort(oldStream);

    active.stream = nextStream;
    active.seekOffsetMs = nextStream.startOffsetMs;
    if (shouldPlay) {
      active.loadedSent = true;
      active.awaitingStart = true;
      sendStartStream(client, nextStream);
      status = {
        ...status,
        state: "playing",
        position: nextStream.startOffsetMs,
        duration: Math.max(status.duration, nextStream.durationMs),
        isFinished: false,
        outputPath: nextStream.outputPath,
      };
    } else {
      active.loadedSent = false;
      active.awaitingStart = false;
      status = {
        ...status,
        state: previousState === "paused" ? "paused" : "stopped",
        position: nextStream.startOffsetMs,
        duration: Math.max(status.duration, nextStream.durationMs),
        isFinished: false,
        outputPath: nextStream.outputPath,
      };
    }
    notifyObserver();
  });
};

export const getSqueezeliteOutputStatus = (): SqueezeliteOutputStatus => ({ ...status });

export const releaseSqueezeliteOutput = async (): Promise<void> => {
  ++generation;
  await commandChain;
  const prevCurrent = currentTrack;
  const prevStaged = stagedNext;
  currentTrack = null;
  stagedNext = null;
  selectedId = null;
  status = {
    state: "stopped",
    position: 0,
    duration: 0,
    isFinished: false,
    outputPath: null,
  };
  notifyObserver();
  await Promise.all([
    closeStreamBestEffort(prevCurrent?.stream),
    closeStreamBestEffort(prevStaged?.stream),
  ]);
  await shutdownSqueezeliteStreams();
};
