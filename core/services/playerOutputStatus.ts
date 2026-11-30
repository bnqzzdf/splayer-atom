import type { PlayerOutputPath, PlayerOutputStatus } from "@shared/types/player";
import { isDirectAlsaHardwareOutput } from "@shared/utils/outputDevice";

type AudioEngineModule = typeof import("@splayer/audio-engine");
type PlayerInstance = InstanceType<AudioEngineModule["AudioPlayer"]>;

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

export const projectNativeOutputStatus = (player: PlayerInstance): PlayerOutputStatus => {
  const deviceId = player.getSelectedDeviceName() ?? null;
  const native = player.getStatus();
  const path = nativeOutputPath(native.outputPath);
  const sampleProcessingAvailable =
    path === "processed-pcm" ||
    (path === null &&
      deviceId !== null &&
      isDirectAlsaHardwareOutput(deviceId) &&
      player.getAlsaPlaybackMode() === "processed");
  return {
    deviceId,
    path,
    sampleProcessingAvailable,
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
