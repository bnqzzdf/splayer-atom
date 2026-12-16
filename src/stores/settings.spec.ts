import { afterEach, describe, expect, it, vi } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import { createApp, nextTick } from "vue";
import piniaPersistedstate from "pinia-plugin-persistedstate";
import type { UserPreferencesSettings } from "@shared/types/settings";
import { DEFAULT_SIDEBAR_NAV_GROUPS } from "@/types/settings";
import { defaultSystemConfig } from "@shared/defaults/settings";

const mocks = vi.hoisted(() => ({
  getSnapshot: vi.fn(),
  setSetting: vi.fn().mockResolvedValue(undefined),
  listeners: new Set<(prefs: UserPreferencesSettings) => void>(),
}));

vi.mock("@/core/settingsClient", () => ({
  settingsClient: {
    getSnapshot: mocks.getSnapshot,
    set: mocks.setSetting,
  },
}));

vi.mock("@/core/controlEventClient", () => ({
  subscribeCoreControlEvent: vi.fn((type: string, cb: (prefs: UserPreferencesSettings) => void) => {
    if (type === "preferencesChanged") mocks.listeners.add(cb);
    return () => mocks.listeners.delete(cb);
  }),
}));

import { reconcileHiddenKeys, reconcileNavGroups, useSettingsStore } from "./settings";

describe("folder browse display preference", () => {
  it("defaults to the existing filename ascending presentation", () => {
    setActivePinia(createPinia());
    const settings = useSettingsStore();
    expect(settings.appearance.folderBrowseSort).toBe("name");
    expect(settings.appearance.folderBrowseOrder).toBe("asc");
  });
});

describe("browser presentation persistence migration", () => {
  afterEach(() => localStorage.removeItem("settings"));

  it.each([
    ["default", "classic"],
    ["fullscreen", "fullCover"],
    [undefined, "classic"],
  ])("migrates legacy coverLayout %s into %s", (legacy, expected) => {
    localStorage.setItem("settings", JSON.stringify({ player: { coverLayout: legacy } }));
    const pinia = createPinia();
    pinia.use(piniaPersistedstate);
    createApp(() => null).use(pinia);
    setActivePinia(pinia);

    const settings = useSettingsStore();
    expect(settings.player.layout).toBe(expected);
    const persisted = JSON.parse(localStorage.getItem("settings") || "{}") as {
      player?: Record<string, unknown>;
    };
    expect(persisted.player?.layout).toBe(expected);
    expect(persisted.player).not.toHaveProperty("coverLayout");
  });

  it("migrates the retired AM layout to classic and clears the legacy cover preference", () => {
    localStorage.setItem(
      "settings",
      JSON.stringify({ player: { layout: "apple", coverLayout: "fullscreen" } }),
    );
    const pinia = createPinia();
    pinia.use(piniaPersistedstate);
    createApp(() => null).use(pinia);
    setActivePinia(pinia);

    const settings = useSettingsStore();
    expect(settings.player.layout).toBe("classic");
    const persisted = JSON.parse(localStorage.getItem("settings") || "{}") as {
      player?: Record<string, unknown>;
    };
    expect(persisted.player?.layout).toBe("classic");
    expect(persisted.player).not.toHaveProperty("coverLayout");
  });

  it("restores compact density and page-scoped sort without leaking arbitrary keys", () => {
    localStorage.setItem(
      "settings",
      JSON.stringify({
        appearance: {
          songListDensity: "compact",
          songSortPreferences: {
            songs: { field: "title", order: "desc" },
            album: { field: "track", order: "asc" },
            "playlist:individual": { field: "artist", order: "asc" },
          },
        },
      }),
    );
    const pinia = createPinia();
    pinia.use(piniaPersistedstate);
    createApp(() => null).use(pinia);
    setActivePinia(pinia);
    const settings = useSettingsStore();
    expect(settings.appearance.songListDensity).toBe("compact");
    expect(settings.appearance.songSortPreferences).toEqual({
      songs: { field: "title", order: "desc" },
      album: { field: "track", order: "asc" },
    });
    expect(
      JSON.parse(localStorage.getItem("settings") ?? "{}").appearance.songSortPreferences,
    ).toEqual({
      songs: { field: "title", order: "desc" },
      album: { field: "track", order: "asc" },
    });
  });
});

describe("sidebar navigation migration", () => {
  it("将旧默认本地浏览顺序升级为古典曲库与专辑浏览结构", () => {
    const result = reconcileNavGroups([
      {
        name: "",
        showName: false,
        keys: ["/", "/library", "/artists/local", "/albums/local", "/folders", "/stats"],
      },
      {
        name: "",
        showName: false,
        keys: ["/liked", "/favorites", "/cloud", "/download", "/streaming", "/history"],
      },
    ]);

    expect(result[0].keys).toEqual(DEFAULT_SIDEBAR_NAV_GROUPS[0].keys);
  });

  it("自定义布局自动清理已退役的旧艺术家/歌曲入口，并把新引入的在线平台放到首页之后", () => {
    const result = reconcileNavGroups([
      {
        name: "本地",
        showName: true,
        keys: ["/", "/artists/local", "/library", "/albums/local"],
      },
      {
        name: "其他",
        showName: false,
        keys: [
          "/folders",
          "/stats",
          "/liked",
          "/favorites",
          "/cloud",
          "/download",
          "/streaming",
          "/history",
        ],
      },
    ]);

    expect(result[0]).toEqual({
      name: "本地",
      showName: true,
      keys: ["/", "/platforms", "/albums/local"],
    });
    expect(result[1].keys).not.toContain("/liked");
    expect(result[1].keys).toContain("/favorites");
  });

  it("用户调整过在线平台位置后，迁移不再干预其顺序", () => {
    const result = reconcileNavGroups([
      {
        name: "",
        showName: false,
        keys: ["/", "/albums/local", "/folders", "/platforms"],
      },
      { name: "", showName: false, keys: ["/stats"] },
    ]);

    expect(result[0].keys.indexOf("/platforms")).toBe(3);
    expect(result[0].keys.indexOf("/folders")).toBe(2);
  });

  it("隐藏状态自动过滤已退役入口并保留有效条目", () => {
    expect(reconcileHiddenKeys(["/library", "/songs", "/artists/local", "/stats"])).toEqual([
      "/stats",
    ]);
  });
});

describe("Core user preferences synchronization", () => {
  afterEach(() => {
    localStorage.removeItem("settings");
    mocks.listeners.clear();
    vi.clearAllMocks();
    vi.useRealTimers();
  });

  const makeCoreSnapshot = (preferences: UserPreferencesSettings) => ({
    player: structuredClone(defaultSystemConfig.player),
    library: structuredClone(defaultSystemConfig.library),
    lyric: structuredClone(defaultSystemConfig.lyric),
    localLyric: structuredClone(defaultSystemConfig.localLyric),
    cache: structuredClone(defaultSystemConfig.cache),
    download: structuredClone(defaultSystemConfig.download),
    streaming: structuredClone(defaultSystemConfig.streaming),
    listenbrainz: structuredClone(defaultSystemConfig.listenbrainz),
    preferences,
    system: {
      neteaseRealIp: false,
      networkProxy: structuredClone(defaultSystemConfig.system.networkProxy),
      neteaseScrobbleEnabled: false,
      neteaseScrobbleMode: "ncbl" as const,
    },
  });

  it("applies non-empty Core preferences over local defaults without echoing back", async () => {
    mocks.getSnapshot.mockResolvedValue(
      makeCoreSnapshot({
        locale: "en-US",
        sidebarHiddenKeys: ["/cloud", "/history"],
        songSortPreferences: { album: { field: "track", order: "desc" } },
        showTranslation: false,
      }),
    );

    const pinia = createPinia();
    setActivePinia(pinia);
    const settings = useSettingsStore();

    await settings.syncSystem();
    await nextTick();

    expect(settings.locale).toBe("en-US");
    expect(settings.appearance.sidebarHiddenKeys).toEqual(["/cloud", "/history"]);
    expect(settings.appearance.songSortPreferences).toEqual({
      album: { field: "track", order: "desc" },
    });
    expect(settings.lyric.showTranslation).toBe(false);
    expect(mocks.setSetting).not.toHaveBeenCalled();
  });

  it("migrates browser preferences up to Core when Core preferences are initially empty", async () => {
    mocks.getSnapshot.mockResolvedValue(makeCoreSnapshot({}));
    const pinia = createPinia();
    setActivePinia(pinia);
    const settings = useSettingsStore();
    settings.appearance.sidebarHiddenKeys = ["/stats"];
    settings.locale = "en-US";

    await settings.syncSystem();

    expect(mocks.setSetting).toHaveBeenCalledTimes(1);
    expect(mocks.setSetting).toHaveBeenCalledWith(
      "preferences",
      expect.objectContaining({
        locale: "en-US",
        sidebarHiddenKeys: ["/stats"],
      }),
    );
  });

  it("pushes synced preference changes to Core while keeping device-local settings local", async () => {
    vi.useFakeTimers();
    mocks.getSnapshot.mockResolvedValue(
      makeCoreSnapshot({
        locale: "zh-CN",
        sidebarHiddenKeys: [],
      }),
    );

    const pinia = createPinia();
    setActivePinia(pinia);
    const settings = useSettingsStore();
    await settings.syncSystem();
    mocks.setSetting.mockClear();

    settings.appearance.sidebarCollapsed = true;
    settings.appearance.songListDensity = "compact";
    await nextTick();
    await vi.advanceTimersByTimeAsync(300);
    expect(mocks.setSetting).not.toHaveBeenCalled();

    settings.appearance.sidebarHiddenKeys = ["/history"];
    await nextTick();
    await vi.advanceTimersByTimeAsync(300);
    expect(mocks.setSetting).toHaveBeenCalledTimes(1);
    expect(mocks.setSetting).toHaveBeenCalledWith(
      "preferences",
      expect.objectContaining({ sidebarHiddenKeys: ["/history"] }),
    );
  });

  it("updates local store when Core broadcasts preferencesChanged", async () => {
    mocks.getSnapshot.mockResolvedValue(
      makeCoreSnapshot({
        locale: "zh-CN",
        sidebarHiddenKeys: [],
      }),
    );

    const pinia = createPinia();
    setActivePinia(pinia);
    const settings = useSettingsStore();
    await settings.syncSystem();

    for (const cb of mocks.listeners) {
      cb({
        locale: "en-US",
        sidebarHiddenKeys: ["/stats"],
      });
    }
    await nextTick();

    expect(settings.locale).toBe("en-US");
    expect(settings.appearance.sidebarHiddenKeys).toEqual(["/stats"]);
  });
});
