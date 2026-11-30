import { loadNativeModule } from "@main/utils/nativeLoader";
import { getCoverCacheDir } from "@main/utils/config";
import { playerLog } from "@main/utils/logger";

type AudioEngineModule = typeof import("@splayer/audio-engine");
type PlayerInstance = InstanceType<AudioEngineModule["AudioPlayer"]>;

let audioEngine: AudioEngineModule | null = null;
let playerInstance: PlayerInstance | null = null;

const onCreatedCallbacks: Array<(inst: PlayerInstance) => void> = [];

export const getEngine = (): AudioEngineModule => {
  if (!audioEngine) {
    audioEngine = loadNativeModule<AudioEngineModule>("audio-engine.node", "audio-engine");
    if (!audioEngine) {
      throw new Error("Failed to load audio-engine.node");
    }
  }
  return audioEngine;
};

export const onPlayerCreated = (callback: (inst: PlayerInstance) => void): void => {
  onCreatedCallbacks.push(callback);
};

export const getPlayer = (): PlayerInstance => {
  if (!playerInstance) {
    const mod = getEngine();
    playerInstance = new mod.AudioPlayer();
    playerInstance.setCoverCacheDir(getCoverCacheDir());
    for (const cb of onCreatedCallbacks) {
      cb(playerInstance);
    }
    playerLog.info("播放器实例已创建");
  }
  return playerInstance;
};

export const setNormalizationEnabled = (enabled: boolean): void => {
  if (playerInstance) {
    playerInstance.setNormalizationEnabled(enabled);
  }
};

export const setClippingProtectionEnabled = (enabled: boolean): void => {
  if (playerInstance) {
    playerInstance.setClippingProtectionEnabled(enabled);
  }
};

export const setEqualizerEnabled = (enabled: boolean): void => {
  if (playerInstance) {
    playerInstance.setEqualizerEnabled(enabled);
  }
};

export const setEqualizerBands = (gainsDb: number[]): void => {
  if (playerInstance) {
    playerInstance.setEqualizerBands(gainsDb);
  }
};

export const setPreampGain = (preampDb: number): void => {
  if (playerInstance) {
    playerInstance.setPreampGain(preampDb);
  }
};

export const setFadeDuration = (durationMs: number): void => {
  if (playerInstance) {
    playerInstance.setFadeDuration(durationMs);
  }
};

export const syncCoverCacheDir = (): void => {
  if (playerInstance) {
    playerInstance.setCoverCacheDir(getCoverCacheDir());
  }
};
