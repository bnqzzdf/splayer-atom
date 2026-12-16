import { store } from "@main/store";
import type { ConfigPath } from "@main/store/types";
import {
  setEqualizerBands,
  setEqualizerEnabled,
  setFadeDuration,
  setClippingProtectionEnabled,
  setNormalizationEnabled,
  setPreampGain,
} from "@main/services/engine";
import {
  assertSampleProcessingAvailable,
  refreshPlaybackPreload,
  syncSqueezeliteServerFromSettings,
} from "@main/services/playbackSession";
import { applyListenBrainzSettingChange } from "@main/services/listenbrainz";
import { publishCoreControlEvent } from "@main/services/coreControlEvents";
import { isCoreSettingPath, type CoreSettingsSnapshot } from "@shared/types/settings";

const SAMPLE_PROCESSING_SETTING_PATHS = new Set([
  "player.loudnessNormalization",
  "player.clippingProtection",
  "player.equalizer.enabled",
  "player.equalizer.bands",
  "player.equalizer.preamp",
  "player.fadeEnabled",
  "player.fadeDuration",
]);

const applySampleProcessingChange = (keyPath: string, value: unknown): void => {
  switch (keyPath) {
    case "player.loudnessNormalization":
      setNormalizationEnabled(value as boolean);
      break;
    case "player.clippingProtection":
      setClippingProtectionEnabled(value as boolean);
      break;
    case "player.equalizer.enabled":
      setEqualizerEnabled(value as boolean);
      break;
    case "player.equalizer.bands":
      setEqualizerBands(value as number[]);
      break;
    case "player.equalizer.preamp":
      setPreampGain(value as number);
      break;
    case "player.fadeEnabled":
      setFadeDuration(value === true ? store.get("player.fadeDuration") : 0);
      break;
    case "player.fadeDuration":
      setFadeDuration(store.get("player.fadeEnabled") ? Number(value) : 0);
      break;
  }
};

const applyCoreSettingChange = (keyPath: string): void => {
  switch (keyPath) {
    case "player.songLevel":
    case "player.allowTrialPlay":
    case "player.preloadNextTrack":
    case "player.sacdUpnpFormat":
      refreshPlaybackPreload();
      break;
    case "player.squeezeliteEnabled":
    case "player.squeezelitePort":
      void syncSqueezeliteServerFromSettings();
      break;
    case "listenbrainz.enabled":
    case "listenbrainz.sendNowPlaying":
      applyListenBrainzSettingChange(keyPath);
      break;
    default:
      if (keyPath === "preferences" || keyPath.startsWith("preferences.")) {
        publishCoreControlEvent({
          type: "preferencesChanged",
          data: store.get("preferences"),
        });
      }
      break;
  }
};

export const getCoreSettingsSnapshot = (): CoreSettingsSnapshot => ({
  player: store.get("player"),
  library: store.get("library"),
  lyric: store.get("lyric"),
  localLyric: store.get("localLyric"),
  cache: store.get("cache"),
  download: store.get("download"),
  streaming: store.get("streaming"),
  listenbrainz: store.get("listenbrainz"),
  preferences: store.get("preferences"),
  system: {
    neteaseRealIp: store.get("system.neteaseRealIp"),
    networkProxy: store.get("system.networkProxy"),
    neteaseScrobbleEnabled: store.get("system.neteaseScrobbleEnabled"),
    neteaseScrobbleMode: store.get("system.neteaseScrobbleMode"),
  },
});

export const setCoreSetting = (keyPath: string, value: unknown): void => {
  if (!isCoreSettingPath(keyPath)) {
    throw new Error(`非 Core Settings 路径: ${keyPath}`);
  }
  if (
    keyPath === "preferences" &&
    (typeof value !== "object" || value === null || Array.isArray(value))
  ) {
    throw new Error("invalid_preferences");
  }
  if (SAMPLE_PROCESSING_SETTING_PATHS.has(keyPath)) {
    assertSampleProcessingAvailable();
    applySampleProcessingChange(keyPath, value);
    store.set(keyPath as ConfigPath, value);
    return;
  }
  store.set(keyPath as ConfigPath, value);
  applyCoreSettingChange(keyPath);
};
