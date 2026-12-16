import { afterEach, describe, expect, it } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import { createApp } from "vue";
import piniaPersistedstate from "pinia-plugin-persistedstate";
import { DEFAULT_SIDEBAR_NAV_GROUPS } from "@/types/settings";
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
