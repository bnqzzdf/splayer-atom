import type {
  PlayerSettings,
  LyricSettings,
  AppearanceSettings,
  LyricSourcePreference,
  SidebarNavGroup,
  SidebarPlaylistOrder,
  SpringPreset,
  PresetSettings,
} from "@/types/settings";
import {
  DEFAULT_LYRIC_FORMAT_ORDER,
  DEFAULT_LYRIC_SOURCE_ORDER,
  SUPPORTED_LYRIC_PLATFORMS,
  DEFAULT_SIDEBAR_NAV_GROUPS,
  SIDEBAR_GROUP_MY_PLAYLISTS,
  SIDEBAR_GROUP_SUBSCRIBED,
  SPRING_PRESETS,
  resolvePlayerLayout,
} from "@/types/settings";
import {
  isCoreSettingPath,
  type SystemConfig,
  type LocaleCode,
  type UserPreferencesSettings,
} from "@shared/types/settings";
import { defaultSystemConfig } from "@shared/defaults/settings";
import { setByPath } from "@shared/utils/path";
import { subscribeCoreControlEvent } from "@/core/controlEventClient";
import { settingsClient } from "@/core/settingsClient";
import { normalizeSongSortPreferences } from "@/types/list";

const WEB_CONTROL_CONFIG_KEY = "splayer/web-control-system";
const WEB_CONTROL_SETTING_PATHS = new Set(["system.onboardingCompleted", "system.uiZoom"]);
const LEGACY_FOLDER_VIEW_MODE_KEY = "atom-folder-view-mode";
const PLATFORMS_NAV_KEY = "/platforms";
const HOME_NAV_KEY = "/";
const LEGACY_DEFAULT_FIRST_NAV_GROUP = [
  "/",
  "/library",
  "/artists/local",
  "/albums/local",
  "/folders",
  "/stats",
];

const loadWebControlEntries = (): Record<string, unknown> => {
  try {
    const raw = localStorage.getItem(WEB_CONTROL_CONFIG_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
};

const applyWebControlEntry = (keyPath: string, value: unknown): void => {
  if (keyPath !== "system.uiZoom" || typeof value !== "number" || !Number.isFinite(value)) return;
  const percent = Math.max(50, Math.min(200, value));
  document.documentElement.style.setProperty("zoom", `${percent}%`);
};

const saveWebControlEntry = (keyPath: string, value: unknown): void => {
  if (!WEB_CONTROL_SETTING_PATHS.has(keyPath)) {
    throw new Error(`Setting is not owned by Web Control: ${keyPath}`);
  }
  const entries = loadWebControlEntries();
  entries[keyPath] = value;
  localStorage.setItem(WEB_CONTROL_CONFIG_KEY, JSON.stringify(entries));
  applyWebControlEntry(keyPath, value);
};

const reconcileOrder = <T>(stored: T[], all: readonly T[]): T[] => {
  const known = stored.filter((item) => all.includes(item));
  const missing = all.filter((item) => !known.includes(item));
  return [...known, ...missing];
};

export const reconcileNavGroups = (stored: unknown): SidebarNavGroup[] => {
  const all = DEFAULT_SIDEBAR_NAV_GROUPS.flatMap((group) => group.keys);
  const seen = new Set<string>();
  const groups: SidebarNavGroup[] = [];
  const source = Array.isArray(stored) ? stored : [];
  const hadPlatforms = source.some(
    (group) =>
      Array.isArray((group as { keys?: unknown } | null)?.keys) &&
      ((group as { keys: unknown[] }).keys as unknown[]).includes(PLATFORMS_NAV_KEY),
  );
  for (let index = 0; index < source.length; index++) {
    const raw = source[index];
    const record = raw as Partial<SidebarNavGroup> | null;
    if (!Array.isArray(record?.keys)) continue;
    const keysSource =
      index === 0 &&
      record.keys.length === LEGACY_DEFAULT_FIRST_NAV_GROUP.length &&
      record.keys.every((key, keyIndex) => key === LEGACY_DEFAULT_FIRST_NAV_GROUP[keyIndex])
        ? DEFAULT_SIDEBAR_NAV_GROUPS[0].keys
        : record.keys;
    const keys: string[] = [];
    for (const key of keysSource) {
      if (!all.includes(key) || seen.has(key)) continue;
      seen.add(key);
      keys.push(key);
    }
    groups.push({
      name: typeof record.name === "string" ? record.name : "",
      showName: record.showName === true,
      keys,
    });
  }
  if (groups.length === 0)
    return DEFAULT_SIDEBAR_NAV_GROUPS.map((group) => ({ ...group, keys: [...group.keys] }));
  const missing = all.filter((key) => !seen.has(key));
  if (missing.length > 0) groups[groups.length - 1].keys.push(...missing);
  if (!hadPlatforms) {
    const first = groups[0];
    const at = first.keys.indexOf(PLATFORMS_NAV_KEY);
    if (at >= 0) first.keys.splice(at, 1);
    const home = first.keys.indexOf(HOME_NAV_KEY);
    first.keys.splice(home >= 0 ? home + 1 : 0, 0, PLATFORMS_NAV_KEY);
  }
  return groups;
};

export const reconcileHiddenKeys = (stored: string[]): string[] => {
  const valid = new Set([
    ...DEFAULT_SIDEBAR_NAV_GROUPS.flatMap((group) => group.keys),
    SIDEBAR_GROUP_MY_PLAYLISTS,
    SIDEBAR_GROUP_SUBSCRIBED,
  ]);
  return stored.filter((key) => key !== "/" && (valid.has(key) || key.startsWith("/collection/")));
};

const reconcilePlaylistOrder = (stored: unknown): SidebarPlaylistOrder => {
  const record = (stored ?? {}) as Partial<Record<keyof SidebarPlaylistOrder, unknown>>;
  const orderOf = (value: unknown): string[] =>
    Array.isArray(value) ? value.filter((key) => typeof key === "string") : [];
  return {
    myLocal: orderOf(record.myLocal),
    myOnline: orderOf(record.myOnline),
    subscribed: orderOf(record.subscribed),
  };
};

export const useSettingsStore = defineStore(
  "settings",
  () => {
    const locale = ref<LocaleCode>("zh-CN");

    const appearance = reactive<AppearanceSettings>({
      songListDensity: "normal",
      songSortPreferences: {},
      layoutMode: "default",
      folderViewMode: "list",
      folderBrowseSort: "name",
      folderBrowseOrder: "asc",
      routeTransition: "fade",
      sidebarCollapsed: false,
      sidebarPlaylistCover: false,
      sidebarNavGroups: DEFAULT_SIDEBAR_NAV_GROUPS.map((group) => ({
        ...group,
        keys: [...group.keys],
      })),
      sidebarHiddenKeys: [],
      sidebarKeepEmptyDivider: false,
      sidebarNameWithDivider: false,
      sidebarPlaylistOrder: { myLocal: [], myOnline: [], subscribed: [] },
      showStatsInSidebar: true,
      showQualitySwitch: false,
      closeAction: "hide",
      rememberCloseChoice: false,
      fontFamily: "",
    });

    const player = reactive<PlayerSettings>({
      playerBgType: "blur",
      playerBgFps: 30,
      playerBgFlowSpeed: 4,
      playerBgRenderScale: 0.5,
      playerBgFreezeOnPause: false,
      layout: "classic",
      coverLyricRatio: 0.45,
      autoCenterCover: true,
      showPlaybackSource: false,
      followCoverColor: true,
      autoImmersive: true,
      outputDevice: null,
      timeFormat: "current-total",
      showProgressTooltip: true,
      showProgressLyric: false,
      snapToLyric: false,
      showLyricInBar: true,
    });

    const preset = reactive<PresetSettings>({
      uncensorProfanity: false,
      hideVipTag: false,
      hideQualityTag: false,
      showSubtitle: true,
    });

    const lyric = reactive<LyricSettings>({
      lyricSourcePreference: "auto",
      lyricSourceOrder: [...DEFAULT_LYRIC_SOURCE_ORDER],
      lyricFormatOrder: [...DEFAULT_LYRIC_FORMAT_ORDER],
      smartPreferOnline: false,
      preferPluginLyric: false,
      detectBackgroundLyrics: true,
      adaptiveFontSize: true,
      fontSize: 48,
      fontWeight: 700,
      lyricBlendMode: "normal",
      fontFamily: "",
      fontFamilyLatin: "",
      fontFamilyJapanese: "",
      fontFamilyKorean: "",
      fontFamilyChinese: "",
      showTranslation: true,
      showRomanization: true,
      amllShowLineRomanization: true,
      amllShowWordRomanization: true,
      enableWordHighlight: true,
      enableFloatAnimation: false,
      enableEmphasizeEffect: false,
      enableBlur: false,
      hidePassedLines: false,
      springPreset: "default",
      springMass: 0.9,
      springDamping: 15,
      springStiffness: 90,
      alignPosition: 0.35,
      wordFadeWidth: 0.5,
      inactiveAlpha: 0.2,
      enableExcludeLyrics: true,
      excludeLyricsUserKeywords: [],
      excludeLyricsUserRegexes: [],
      engine: "physics",
      useAMSpring: true,
      amllVerticalSpringMass: 1,
      amllVerticalSpringDamping: 15,
      amllVerticalSpringStiffness: 100,
      amllVerticalSpringSoft: false,
      amllScaleSpringMass: 1,
      amllScaleSpringDamping: 20,
      amllScaleSpringStiffness: 100,
      amllScaleSpringSoft: false,
      amllCleanUnintentionalOverlaps: true,
      amllTryAdvanceStartTime: true,
      amllConvertExcessiveBackgroundLines: true,
      amllSyncMainAndBackgroundLines: true,
      amllNormalizeSpaces: true,
      amllResetLineTimestamps: true,
    });

    const system = reactive<SystemConfig>(structuredClone(defaultSystemConfig));

    const deepAssign = (target: Record<string, unknown>, source: Record<string, unknown>): void => {
      for (const key of Object.keys(source)) {
        const next = source[key];
        const cur = target[key];
        if (
          next &&
          typeof next === "object" &&
          !Array.isArray(next) &&
          cur &&
          typeof cur === "object" &&
          !Array.isArray(cur)
        ) {
          deepAssign(cur as Record<string, unknown>, next as Record<string, unknown>);
        } else if (cur !== next) {
          target[key] = next;
        }
      }
    };

    const extractPreferencesSnapshot = (): UserPreferencesSettings => ({
      locale: locale.value,
      sidebarNavGroups: appearance.sidebarNavGroups.map((group) => ({
        name: group.name,
        showName: group.showName,
        keys: [...group.keys],
      })),
      sidebarHiddenKeys: [...appearance.sidebarHiddenKeys],
      sidebarKeepEmptyDivider: appearance.sidebarKeepEmptyDivider,
      sidebarNameWithDivider: appearance.sidebarNameWithDivider,
      sidebarPlaylistOrder: {
        myLocal: [...appearance.sidebarPlaylistOrder.myLocal],
        myOnline: [...appearance.sidebarPlaylistOrder.myOnline],
        subscribed: [...appearance.sidebarPlaylistOrder.subscribed],
      },
      sidebarPlaylistCover: appearance.sidebarPlaylistCover,
      showStatsInSidebar: appearance.showStatsInSidebar,
      songSortPreferences: Object.fromEntries(
        Object.entries(appearance.songSortPreferences).map(([k, v]) => [k, { ...v }]),
      ),
      folderBrowseSort: appearance.folderBrowseSort,
      folderBrowseOrder: appearance.folderBrowseOrder,
      lyricSourcePreference: lyric.lyricSourcePreference,
      lyricSourceOrder: [...lyric.lyricSourceOrder],
      lyricFormatOrder: [...lyric.lyricFormatOrder],
      smartPreferOnline: lyric.smartPreferOnline,
      preferPluginLyric: lyric.preferPluginLyric,
      detectBackgroundLyrics: lyric.detectBackgroundLyrics,
      showTranslation: lyric.showTranslation,
      showRomanization: lyric.showRomanization,
      amllShowLineRomanization: lyric.amllShowLineRomanization,
      amllShowWordRomanization: lyric.amllShowWordRomanization,
      enableExcludeLyrics: lyric.enableExcludeLyrics,
      excludeLyricsUserKeywords: [...lyric.excludeLyricsUserKeywords],
      excludeLyricsUserRegexes: [...lyric.excludeLyricsUserRegexes],
    });

    let corePreferencesReady = false;
    let lastSyncedPreferencesJson = "";
    let unsubscribePreferencesChanged: (() => void) | null = null;

    const applyPreferencesSnapshot = (prefs: UserPreferencesSettings | undefined): void => {
      if (!prefs || typeof prefs !== "object") return;
      if (prefs.locale === "zh-CN" || prefs.locale === "en-US") {
        locale.value = prefs.locale;
      }
      if (Array.isArray(prefs.sidebarNavGroups)) {
        appearance.sidebarNavGroups = reconcileNavGroups(prefs.sidebarNavGroups);
      }
      if (Array.isArray(prefs.sidebarHiddenKeys)) {
        appearance.sidebarHiddenKeys = reconcileHiddenKeys(
          prefs.sidebarHiddenKeys.filter((key): key is string => typeof key === "string"),
        );
      }
      if (typeof prefs.sidebarKeepEmptyDivider === "boolean") {
        appearance.sidebarKeepEmptyDivider = prefs.sidebarKeepEmptyDivider;
      }
      if (typeof prefs.sidebarNameWithDivider === "boolean") {
        appearance.sidebarNameWithDivider = prefs.sidebarNameWithDivider;
      }
      if (prefs.sidebarPlaylistOrder && typeof prefs.sidebarPlaylistOrder === "object") {
        appearance.sidebarPlaylistOrder = reconcilePlaylistOrder(prefs.sidebarPlaylistOrder);
      }
      if (typeof prefs.sidebarPlaylistCover === "boolean") {
        appearance.sidebarPlaylistCover = prefs.sidebarPlaylistCover;
      }
      if (typeof prefs.showStatsInSidebar === "boolean") {
        appearance.showStatsInSidebar = prefs.showStatsInSidebar;
      }
      if (prefs.songSortPreferences && typeof prefs.songSortPreferences === "object") {
        appearance.songSortPreferences = normalizeSongSortPreferences(prefs.songSortPreferences);
      }
      if (
        prefs.folderBrowseSort === "name" ||
        prefs.folderBrowseSort === "mtime" ||
        prefs.folderBrowseSort === "track"
      ) {
        appearance.folderBrowseSort = prefs.folderBrowseSort;
      }
      if (prefs.folderBrowseOrder === "asc" || prefs.folderBrowseOrder === "desc") {
        appearance.folderBrowseOrder = prefs.folderBrowseOrder;
      }
      if (
        prefs.lyricSourcePreference === "auto" ||
        prefs.lyricSourcePreference === "self" ||
        (SUPPORTED_LYRIC_PLATFORMS as readonly string[]).includes(prefs.lyricSourcePreference ?? "")
      ) {
        lyric.lyricSourcePreference = prefs.lyricSourcePreference as LyricSourcePreference;
      }
      if (Array.isArray(prefs.lyricSourceOrder)) {
        lyric.lyricSourceOrder = reconcileOrder(
          prefs.lyricSourceOrder as LyricSettings["lyricSourceOrder"],
          SUPPORTED_LYRIC_PLATFORMS,
        );
      }
      if (Array.isArray(prefs.lyricFormatOrder)) {
        lyric.lyricFormatOrder = reconcileOrder(
          prefs.lyricFormatOrder as LyricSettings["lyricFormatOrder"],
          DEFAULT_LYRIC_FORMAT_ORDER,
        );
      }
      if (typeof prefs.smartPreferOnline === "boolean") {
        lyric.smartPreferOnline = prefs.smartPreferOnline;
      }
      if (typeof prefs.preferPluginLyric === "boolean") {
        lyric.preferPluginLyric = prefs.preferPluginLyric;
      }
      if (typeof prefs.detectBackgroundLyrics === "boolean") {
        lyric.detectBackgroundLyrics = prefs.detectBackgroundLyrics;
      }
      if (typeof prefs.showTranslation === "boolean") {
        lyric.showTranslation = prefs.showTranslation;
      }
      if (typeof prefs.showRomanization === "boolean") {
        lyric.showRomanization = prefs.showRomanization;
      }
      if (typeof prefs.amllShowLineRomanization === "boolean") {
        lyric.amllShowLineRomanization = prefs.amllShowLineRomanization;
      }
      if (typeof prefs.amllShowWordRomanization === "boolean") {
        lyric.amllShowWordRomanization = prefs.amllShowWordRomanization;
      }
      if (typeof prefs.enableExcludeLyrics === "boolean") {
        lyric.enableExcludeLyrics = prefs.enableExcludeLyrics;
      }
      if (Array.isArray(prefs.excludeLyricsUserKeywords)) {
        lyric.excludeLyricsUserKeywords = prefs.excludeLyricsUserKeywords.filter(
          (item): item is string => typeof item === "string",
        );
      }
      if (Array.isArray(prefs.excludeLyricsUserRegexes)) {
        lyric.excludeLyricsUserRegexes = prefs.excludeLyricsUserRegexes.filter(
          (item): item is string => typeof item === "string",
        );
      }
      lastSyncedPreferencesJson = JSON.stringify(extractPreferencesSnapshot());
    };

    const pushPreferencesToCore = useDebounceFn((): void => {
      if (!corePreferencesReady) return;
      const snapshot = extractPreferencesSnapshot();
      const nextJson = JSON.stringify(snapshot);
      if (nextJson === lastSyncedPreferencesJson) return;
      lastSyncedPreferencesJson = nextJson;
      void settingsClient.set("preferences", snapshot).catch((err) => {
        console.error("[settings] preferences sync failed", err);
      });
    }, 250);

    watch(
      () => JSON.stringify(extractPreferencesSnapshot()),
      (nextJson) => {
        if (!corePreferencesReady || nextJson === lastSyncedPreferencesJson) return;
        pushPreferencesToCore();
      },
    );

    onScopeDispose(() => {
      unsubscribePreferencesChanged?.();
      unsubscribePreferencesChanged = null;
    });

    const syncSystem = async (): Promise<void> => {
      try {
        for (const [keyPath, value] of Object.entries(loadWebControlEntries())) {
          if (!WEB_CONTROL_SETTING_PATHS.has(keyPath)) continue;
          setByPath(system, keyPath, value);
          applyWebControlEntry(keyPath, value);
        }
        const coreSettings = await settingsClient.getSnapshot();
        deepAssign(
          system as unknown as Record<string, unknown>,
          coreSettings as unknown as Record<string, unknown>,
        );
        const corePrefs = coreSettings.preferences;
        if (corePrefs && typeof corePrefs === "object" && Object.keys(corePrefs).length > 0) {
          applyPreferencesSnapshot(corePrefs);
        } else {
          const snapshot = extractPreferencesSnapshot();
          lastSyncedPreferencesJson = JSON.stringify(snapshot);
          await settingsClient.set("preferences", snapshot);
        }
        corePreferencesReady = true;
        if (!unsubscribePreferencesChanged) {
          unsubscribePreferencesChanged = subscribeCoreControlEvent(
            "preferencesChanged",
            (nextPrefs) => {
              applyPreferencesSnapshot(nextPrefs);
            },
          );
        }
      } catch {}
    };

    const setSystem = async (keyPath: string, value: unknown): Promise<void> => {
      setByPath(system, keyPath, value);
      try {
        if (isCoreSettingPath(keyPath)) {
          await settingsClient.set(keyPath, value);
        } else {
          saveWebControlEntry(keyPath, value);
        }
      } catch (err) {
        console.error("[settings] setting write failed", keyPath, err);
      }
    };

    const afterLocalChange = (path: string, value: unknown): void => {
      if (path === "lyric.springPreset" && value !== "custom") {
        const params = SPRING_PRESETS[value as Exclude<SpringPreset, "custom">];
        lyric.springMass = params.mass;
        lyric.springDamping = params.damping;
        lyric.springStiffness = params.stiffness;
      }
    };

    return {
      locale,
      appearance,
      player,
      preset,
      lyric,
      system,
      syncSystem,
      setSystem,
      afterLocalChange,
    };
  },
  {
    persist: {
      storage: localStorage,
      omit: ["system"],
      afterHydrate: ({ store }) => {
        const { lyric, appearance, player } = store as unknown as {
          lyric: LyricSettings;
          appearance: AppearanceSettings;
          player: Record<string, unknown>;
        };
        for (const key of [
          "playerBgBeat",
          "enableSpectrum",
          "spectrumBarWidth",
          "reverseSpectrum",
        ]) {
          delete player[key];
        }
        if (typeof lyric.detectBackgroundLyrics !== "boolean") {
          lyric.detectBackgroundLyrics = true;
        }
        const saved = JSON.parse(localStorage.getItem(store.$id) || "{}") as {
          appearance?: {
            songListDensity?: unknown;
            songSortPreferences?: unknown;
            folderViewMode?: unknown;
            folderBrowseSort?: unknown;
            folderBrowseOrder?: unknown;
          };
          player?: {
            layout?: unknown;
            coverLayout?: unknown;
          };
        };
        let persistAppearanceMigration = false;
        if (
          saved.appearance?.songListDensity !== "compact" &&
          saved.appearance?.songListDensity !== "normal"
        ) {
          appearance.songListDensity = "normal";
          persistAppearanceMigration = true;
        }
        const validSongSort = normalizeSongSortPreferences(saved.appearance?.songSortPreferences);
        if (
          JSON.stringify(validSongSort) !==
          JSON.stringify(saved.appearance?.songSortPreferences ?? {})
        ) {
          persistAppearanceMigration = true;
        }
        appearance.songSortPreferences = validSongSort;
        const layout = resolvePlayerLayout(saved.player?.layout, saved.player?.coverLayout);
        const persistPlayerMigration = saved.player?.layout !== layout || "coverLayout" in player;
        player.layout = layout;
        delete player.coverLayout;
        const persistedMode = saved.appearance?.folderViewMode;
        const legacyMode = sessionStorage.getItem(LEGACY_FOLDER_VIEW_MODE_KEY);
        if (persistedMode !== "list" && persistedMode !== "grid") {
          if (legacyMode === "list" || legacyMode === "grid") {
            appearance.folderViewMode = legacyMode;
          } else {
            appearance.folderViewMode = "list";
          }
          persistAppearanceMigration = true;
        }
        sessionStorage.removeItem(LEGACY_FOLDER_VIEW_MODE_KEY);
        const persistedSort = saved.appearance?.folderBrowseSort;
        if (persistedSort !== "name" && persistedSort !== "mtime" && persistedSort !== "track") {
          appearance.folderBrowseSort = "name";
          persistAppearanceMigration = true;
        }
        const persistedOrder = saved.appearance?.folderBrowseOrder;
        if (persistedOrder !== "asc" && persistedOrder !== "desc") {
          appearance.folderBrowseOrder = "asc";
          persistAppearanceMigration = true;
        }
        if (persistAppearanceMigration || persistPlayerMigration) store.$persist();
        lyric.lyricSourceOrder = reconcileOrder(lyric.lyricSourceOrder, SUPPORTED_LYRIC_PLATFORMS);
        if (lyric.lyricSourcePreference === "qobuz" || lyric.lyricSourcePreference === "tidal") {
          lyric.lyricSourcePreference = "auto";
        }
        lyric.lyricFormatOrder = reconcileOrder(lyric.lyricFormatOrder, DEFAULT_LYRIC_FORMAT_ORDER);
        appearance.sidebarNavGroups = reconcileNavGroups(appearance.sidebarNavGroups ?? []);
        appearance.sidebarHiddenKeys = reconcileHiddenKeys(appearance.sidebarHiddenKeys ?? []);
        appearance.sidebarPlaylistOrder = reconcilePlaylistOrder(appearance.sidebarPlaylistOrder);
      },
    },
  },
);
