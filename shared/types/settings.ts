import type { PluginsConfig, PluginQuality } from "./plugin";
import type { DownloadLyricFormat, DownloadFolderScheme } from "./download";

export type LocaleCode = "zh-CN" | "en-US";

export const LOCALES: { value: LocaleCode; label: string }[] = [
  { value: "zh-CN", label: "简体中文" },
  { value: "en-US", label: "English" },
];

export type EqualizerPreset =
  | "flat"
  | "custom"
  | "pop"
  | "rock"
  | "classical"
  | "electronic"
  | "bass"
  | "vocal"
  | "dance"
  | "soft";

export interface EqualizerSettings {
  enabled: boolean;
  preset: EqualizerPreset;
  bands: number[];
  preamp: number;
}

export type AlsaPlaybackMode = "direct" | "processed";

export type SacdUpnpFormat = "dff" | "dsf";

export interface PlayerSettings {
  autoPlay: boolean;
  rememberLastTrack: boolean;
  fadeEnabled: boolean;
  fadeDuration: number;
  outputDevice: string | null;
  alsaPlaybackMode: AlsaPlaybackMode;
  sacdUpnpFormat: SacdUpnpFormat;
  squeezeliteEnabled: boolean;
  squeezelitePort: number;
  volume: number;
  songLevel: PluginQuality;
  allowTrialPlay: boolean;
  preloadNextTrack: boolean;
  pauseOnDeviceSwitch: boolean;
  fuckDjMode: boolean;
  loudnessNormalization: boolean;
  clippingProtection: boolean;
  equalizer: EqualizerSettings;
  lyricOffsets: Record<string, number>;
}

export interface ListenBrainzSettings {
  enabled: boolean;
  sendNowPlaying: boolean;
}

export interface LibrarySettings {
  scanDirs: string[];
  pinnedFolders: string[];
}

export interface StreamingSettings {
  enabled: boolean;
}

export type NetworkProxyProtocol = "off" | "http" | "https" | "socks5";

export interface NetworkProxySettings {
  protocol: NetworkProxyProtocol;
  host: string;
  port: number;
}

export interface OnlineLyricSettings {
  enableOnlineTTMLLyric: boolean;
  amllDbServer: string;
}

export interface LocalLyricSettings {
  enableLocalTTMLOverride: boolean;
  repoDir: string;
}

export interface SongCacheSettings {
  enabled: boolean;
  cacheStreaming: boolean;
  sizeLimitGb: number;
}

export interface CacheSettings {
  dir: string | null;
  songCache: SongCacheSettings;
}

export interface DownloadSettings {
  enabled: boolean;
  dir: string | null;
  quality: PluginQuality;
  usePlaybackForDownload: boolean;
  fileTemplate: string;
  folderScheme: DownloadFolderScheme;
  overwritePolicy: "rename" | "overwrite" | "skip";
  embedCover: boolean;
  embedMeta: boolean;
  embedLyric: boolean;
  writeLrc: boolean;
  saveTtml: boolean;
  lyricFileFormat: DownloadLyricFormat;
}

export type NeteaseScrobbleMode = "legacy" | "ncbl";

export type KugouLoginVersion = "standard" | "concept";

export interface SyncedSidebarNavGroup {
  name: string;
  showName: boolean;
  keys: string[];
}

export interface SyncedSidebarPlaylistOrder {
  myLocal: string[];
  myOnline: string[];
  subscribed: string[];
}

export interface SyncedSongSortPreference {
  field: string;
  order: "asc" | "desc";
}

export interface UserPreferencesSettings {
  locale?: LocaleCode;
  sidebarNavGroups?: SyncedSidebarNavGroup[];
  sidebarHiddenKeys?: string[];
  sidebarKeepEmptyDivider?: boolean;
  sidebarNameWithDivider?: boolean;
  sidebarPlaylistOrder?: SyncedSidebarPlaylistOrder;
  sidebarPlaylistCover?: boolean;
  showStatsInSidebar?: boolean;
  songSortPreferences?: Record<string, SyncedSongSortPreference>;
  folderBrowseSort?: "name" | "mtime" | "track";
  folderBrowseOrder?: "asc" | "desc";
  lyricSourcePreference?: string;
  lyricSourceOrder?: string[];
  lyricFormatOrder?: string[];
  smartPreferOnline?: boolean;
  preferPluginLyric?: boolean;
  detectBackgroundLyrics?: boolean;
  showTranslation?: boolean;
  showRomanization?: boolean;
  amllShowLineRomanization?: boolean;
  amllShowWordRomanization?: boolean;
  enableExcludeLyrics?: boolean;
  excludeLyricsUserKeywords?: string[];
  excludeLyricsUserRegexes?: string[];
}

export interface SystemConfig {
  player: PlayerSettings;
  library: LibrarySettings;
  lyric: OnlineLyricSettings;
  localLyric: LocalLyricSettings;
  cache: CacheSettings;
  download: DownloadSettings;
  streaming: StreamingSettings;
  listenbrainz: ListenBrainzSettings;
  preferences: UserPreferencesSettings;
  system: {
    uiZoom: number;
    onboardingCompleted: boolean;
    neteaseRealIp: boolean;
    kugouLoginVersion: KugouLoginVersion;
    networkProxy: NetworkProxySettings;
    neteaseScrobbleEnabled: boolean;
    neteaseScrobbleMode: NeteaseScrobbleMode;
  };
  plugins: PluginsConfig;
}

export interface CoreSettingsSnapshot {
  player: PlayerSettings;
  library: LibrarySettings;
  lyric: OnlineLyricSettings;
  localLyric: LocalLyricSettings;
  cache: CacheSettings;
  download: DownloadSettings;
  streaming: StreamingSettings;
  listenbrainz: ListenBrainzSettings;
  preferences: UserPreferencesSettings;
  system: Pick<
    SystemConfig["system"],
    "neteaseRealIp" | "networkProxy" | "neteaseScrobbleEnabled" | "neteaseScrobbleMode"
  >;
}

const CORE_OWNED_SETTING_PREFIXES = [
  "player.",
  "library.",
  "lyric.",
  "localLyric.",
  "cache.",
  "download.",
  "streaming.",
  "listenbrainz.",
  "preferences.",
  "system.networkProxy.",
] as const;

const CORE_SETTING_PREFIXES = [
  "player.",
  "lyric.",
  "localLyric.",
  "cache.songCache.",
  "download.",
  "listenbrainz.",
  "preferences.",
  "system.networkProxy.",
] as const;

const CORE_SETTING_PATHS = new Set([
  "streaming.enabled",
  "preferences",
  "system.neteaseRealIp",
  "system.neteaseScrobbleEnabled",
  "system.neteaseScrobbleMode",
  "system.networkProxy",
]);

const CORE_OWNED_SETTING_PATHS = new Set(CORE_SETTING_PATHS);

const DEDICATED_CORE_SETTING_PATHS = new Set([
  "player.outputDevice",
  "player.volume",
  "player.lyricOffsets",
  "cache.dir",
  "download.dir",
]);

export const isCoreOwnedSettingPath = (keyPath: string): boolean => {
  if (CORE_OWNED_SETTING_PATHS.has(keyPath)) return true;
  return CORE_OWNED_SETTING_PREFIXES.some((prefix) => keyPath.startsWith(prefix));
};

export const isCoreSettingPath = (keyPath: string): boolean => {
  if (DEDICATED_CORE_SETTING_PATHS.has(keyPath)) return false;
  if (CORE_SETTING_PATHS.has(keyPath)) return true;
  return CORE_SETTING_PREFIXES.some((prefix) => keyPath.startsWith(prefix));
};
