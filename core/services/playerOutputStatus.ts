import type {
  AudioQuality,
  PlayerOutputPath,
  PlayerOutputStatus,
  PlayerSignalPath,
  PlayerSignalPathTransport,
  Track,
  TrackDetail,
} from "@shared/types/player";
import type { AlsaPlaybackMode } from "@shared/types/settings";
import {
  isDirectAlsaHardwareOutput,
  isDirettaOutput,
  isSqueezeliteOutput,
  isUpnpOutput,
} from "@shared/utils/outputDevice";
import * as nowPlaying from "@main/services/nowPlaying";

type AudioEngineModule = typeof import("@splayer/audio-engine");
type PlayerInstance = InstanceType<AudioEngineModule["AudioPlayer"]>;

export interface SignalPathProjectionInput {
  deviceId: string | null;
  alsaPlaybackMode?: AlsaPlaybackMode;
  path: PlayerOutputPath;
  track?: Track | null;
  detail?: TrackDetail | null;
}

const nativeOutputPath = (value: string | null | undefined): PlayerOutputPath => {
  switch (value) {
    case "exact-pcm":
    case "native-dsd":
    case "decoded-pcm":
    case "processed-pcm":
      return value;
    default:
      return null;
  }
};

const isLogicalDsdQuality = (quality: AudioQuality | undefined): boolean =>
  Boolean(
    quality &&
      quality.bitsPerSample === 1 &&
      quality.sampleRate >= 2_822_400 &&
      /(?:sacd|dsd|dsf|dff|dst)/i.test(quality.codec),
  );

const resolveSignalPathTransport = (
  deviceId: string,
  path: PlayerOutputPath,
  alsaPlaybackMode?: AlsaPlaybackMode,
): PlayerSignalPathTransport => {
  if (isDirettaOutput(deviceId)) return "diretta";
  if (isUpnpOutput(deviceId)) return "upnp";
  if (isSqueezeliteOutput(deviceId)) return "squeezelite";
  if (isDirectAlsaHardwareOutput(deviceId)) {
    if (path === "processed-pcm") return "alsa-processed";
    if (path === "exact-pcm" || path === "native-dsd" || path === "decoded-pcm") {
      return "alsa-direct";
    }
    return alsaPlaybackMode === "direct" ? "alsa-direct" : "alsa-processed";
  }
  return "alsa-processed";
};

const isPositiveNumber = (value: number | undefined): value is number =>
  typeof value === "number" && Number.isFinite(value) && value > 0;

export const buildPlayerSignalPath = (
  input: SignalPathProjectionInput,
): PlayerSignalPath | undefined => {
  if (!input.deviceId) return undefined;
  const transport = resolveSignalPathTransport(input.deviceId, input.path, input.alsaPlaybackMode);
  const bitPerfect = input.path === "exact-pcm" || input.path === "native-dsd";
  const track = input.track ?? null;
  const detailQuality = input.detail?.quality;
  const trackQuality = track?.quality;
  const primaryQuality = isLogicalDsdQuality(trackQuality)
    ? trackQuality
    : (detailQuality ?? trackQuality);
  const fallbackQuality = primaryQuality === detailQuality ? trackQuality : detailQuality;

  const inputCodec = primaryQuality?.codec?.trim() || fallbackQuality?.codec?.trim() || undefined;
  const inputSampleRate = isPositiveNumber(primaryQuality?.sampleRate)
    ? primaryQuality.sampleRate
    : isPositiveNumber(fallbackQuality?.sampleRate)
      ? fallbackQuality.sampleRate
      : undefined;
  const inputBitsPerSample = isPositiveNumber(primaryQuality?.bitsPerSample)
    ? primaryQuality.bitsPerSample
    : isPositiveNumber(fallbackQuality?.bitsPerSample)
      ? fallbackQuality.bitsPerSample
      : undefined;
  const inputChannels = isPositiveNumber(primaryQuality?.channels)
    ? primaryQuality.channels
    : isPositiveNumber(fallbackQuality?.channels)
      ? fallbackQuality.channels
      : undefined;

  const isCue = Boolean(
    track &&
      (track.cuePath ||
        track.cueAudioPath ||
        track.cueStartMs != null ||
        track.cueStartFrame75 != null),
  );
  const isSacd = Boolean(
    (track?.path && /\.iso(?:$|\|Track\d+\|)/i.test(track.path)) ||
      (track?.cueAudioPath && /\.iso(?:$|\|Track\d+\|)/i.test(track.cueAudioPath)) ||
      (inputCodec && /(?:^|[^a-z])sacd(?:[^a-z]|$)/i.test(inputCodec)),
  );

  return {
    transport,
    bitPerfect,
    path: input.path,
    ...(inputCodec ? { inputCodec } : {}),
    ...(inputSampleRate !== undefined ? { inputSampleRate } : {}),
    ...(inputBitsPerSample !== undefined ? { inputBitsPerSample } : {}),
    ...(inputChannels !== undefined ? { inputChannels } : {}),
    ...(isCue ? { isCue: true } : {}),
    ...(isSacd ? { isSacd: true } : {}),
  };
};

export const projectNativeOutputStatus = (
  player: PlayerInstance,
  context?: { track?: Track | null; detail?: TrackDetail | null },
): PlayerOutputStatus => {
  const deviceId = player.getSelectedDeviceName() ?? null;
  const native = player.getStatus();
  const path = nativeOutputPath(native.outputPath);
  const alsaPlaybackMode = player.getAlsaPlaybackMode() === "processed" ? "processed" : "direct";
  const sampleProcessingAvailable =
    path === "processed-pcm" ||
    (path === null &&
      deviceId !== null &&
      isDirectAlsaHardwareOutput(deviceId) &&
      player.getAlsaPlaybackMode() === "processed");
  const current = context ?? nowPlaying.snapshot();
  const signalPath = buildPlayerSignalPath({
    deviceId,
    alsaPlaybackMode,
    path,
    track: current.track,
    detail: current.detail,
  });
  return {
    deviceId,
    path,
    sampleProcessingAvailable,
    ...(signalPath ? { signalPath } : {}),
  };
};

export const projectNativeEffectiveControls = (player: PlayerInstance) => {
  const output = projectNativeOutputStatus(player);
  return {
    output,
    volume: output.sampleProcessingAvailable ? player.getVolume() : 1,
    speed: output.sampleProcessingAvailable ? player.getSpeed() : 1,
  };
};
