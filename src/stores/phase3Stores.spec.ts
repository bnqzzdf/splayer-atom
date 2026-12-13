import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import { mount } from "@vue/test-utils";
import { createI18n } from "vue-i18n";
import type { Track } from "@shared/types/player";
import type { PlaylistDetail } from "@shared/types/playlist";
import type {
  FormatDistributionItem,
  RecentTrackHistoryItem,
  RecentWorkHistoryItem,
  TopComposerStat,
  TopPerformerStat,
  TopWorkStat,
} from "@shared/types/stats";
import zhCN from "@/i18n/locales/zh-CN.json";

const statsMocks = vi.hoisted(() => ({
  getRecentTracksDetailed: vi.fn<() => Promise<RecentTrackHistoryItem[]>>(),
  getRecentWorks: vi.fn<() => Promise<RecentWorkHistoryItem[]>>(),
}));

const playlistClientMocks = vi.hoisted(() => ({
  list: vi.fn(),
  get: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  remove: vi.fn(),
  addTracks: vi.fn(),
  addWork: vi.fn(),
  reorder: vi.fn(),
  removeTracks: vi.fn(),
  importLegacy: vi.fn(),
  clear: vi.fn(),
  addPlaylistWorkDetail: vi.fn(),
  reorderPlaylistDetail: vi.fn(),
}));

const routerPushMock = vi.hoisted(() => vi.fn());

vi.mock("@/core/statsClient", () => ({
  statsClient: statsMocks,
}));

vi.mock("@/core/playlistClient", () => ({
  playlistClient: playlistClientMocks,
  addPlaylistWorkDetail: playlistClientMocks.addPlaylistWorkDetail,
  reorderPlaylistDetail: playlistClientMocks.reorderPlaylistDetail,
}));

vi.mock("vue-router", () => ({
  useRouter: () => ({ push: routerPushMock }),
}));

import { useHistoryStore } from "@/stores/history";
import { usePlaylistStore } from "@/stores/playlist";
import StatsClassicalTopList from "@/components/stats/StatsClassicalTopList.vue";
import StatsFormatDistribution from "@/components/stats/StatsFormatDistribution.vue";

const createTestI18n = () =>
  createI18n({
    legacy: false,
    locale: "zh-CN",
    messages: { "zh-CN": zhCN },
  });

const trackA: Track = {
  id: "local:sym9-m1",
  source: "local",
  title: "I. Allegro ma non troppo",
  artists: [{ name: "Ludwig van Beethoven" }],
  duration: 900_000,
  composer: "Ludwig van Beethoven",
  workId: "wrk-sym9",
  workTitle: "Symphony No. 9 in D minor, Op. 125",
};

const trackB: Track = {
  id: "local:sym9-m2",
  source: "local",
  title: "II. Molto vivace",
  artists: [{ name: "Ludwig van Beethoven" }],
  duration: 600_000,
  composer: "Ludwig van Beethoven",
  workId: "wrk-sym9",
  workTitle: "Symphony No. 9 in D minor, Op. 125",
};

beforeEach(() => {
  setActivePinia(createPinia());
  vi.clearAllMocks();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("Phase 3 Core-backed history & playlist stores", () => {
  it("loads recent tracks and recent works from Core and schedules debounced refresh on record", async () => {
    vi.useFakeTimers();
    statsMocks.getRecentTracksDetailed.mockResolvedValue([
      { track: trackA, playedAt: 1700000000000, listenedMs: 850_000, completed: true },
    ]);
    statsMocks.getRecentWorks.mockResolvedValue([
      {
        id: "rw-sym9",
        workId: "wrk-sym9",
        workTitle: "Symphony No. 9 in D minor, Op. 125",
        composer: "Ludwig van Beethoven",
        conductor: "Herbert von Karajan",
        lastPlayedAt: 1700000000000,
        listenedMs: 1_500_000,
        trackCount: 2,
        tracks: [trackA, trackB],
      },
    ]);

    const history = useHistoryStore();
    await history.load();

    expect(history.loaded).toBe(true);
    expect(history.entries).toHaveLength(1);
    expect(history.recentWorks).toHaveLength(1);
    expect(history.tracks[0]?.id).toBe("local:sym9-m1");

    await history.record(trackB);
    expect(history.tracks[0]?.id).toBe("local:sym9-m2");

    await vi.advanceTimersByTimeAsync(1300);
    expect(statsMocks.getRecentTracksDetailed).toHaveBeenCalledTimes(2);
    expect(statsMocks.getRecentWorks).toHaveBeenCalledTimes(2);
  });

  it("preserves workGroups in playlistStore.getDetail and wires addWorkToPlaylist & reorderPlaylist", async () => {
    const detail: PlaylistDetail = {
      id: "pl-1",
      type: "local",
      title: "Evening Symphony",
      trackCount: 2,
      createTime: 1,
      updateTime: 2,
      tracks: [trackA, trackB],
      workGroups: [
        {
          id: "grp-1",
          groupId: "grp-1",
          workId: "wrk-sym9",
          composer: "Ludwig van Beethoven",
          title: "Symphony No. 9 in D minor, Op. 125",
          startIndex: 0,
          trackIds: [trackA.id, trackB.id],
          durationMs: 1_500_000,
        },
      ],
    };
    playlistClientMocks.get.mockResolvedValue(detail);
    playlistClientMocks.addPlaylistWorkDetail.mockResolvedValue(detail);
    playlistClientMocks.reorderPlaylistDetail.mockResolvedValue({
      ...detail,
      tracks: [trackB, trackA],
    });

    const store = usePlaylistStore();
    const fetched = await store.getDetail("pl-1");
    expect(fetched?.workGroups).toHaveLength(1);

    const added = await store.addWorkToPlaylist("pl-1", [trackA.id, trackB.id], {
      groupId: "grp-1",
    });
    expect(playlistClientMocks.addPlaylistWorkDetail).toHaveBeenCalledWith("pl-1", {
      trackIds: [trackA.id, trackB.id],
      groupId: "grp-1",
      position: "append",
    });
    expect(added?.workGroups?.[0]?.title).toContain("Symphony No. 9");
    expect(store.playlists[0]?.trackCount).toBe(2);

    const reordered = await store.reorderPlaylist("pl-1", 0, 1, 2);
    expect(playlistClientMocks.reorderPlaylistDetail).toHaveBeenCalledWith("pl-1", {
      fromIndex: 0,
      toIndex: 1,
      count: 2,
    });
    expect(reordered?.tracks[0]?.id).toBe("local:sym9-m2");
  });

  it("renders classical top lists with navigation and performer role filter", async () => {
    const composers: TopComposerStat[] = [
      {
        composerId: "cmp-beethoven",
        name: "Ludwig van Beethoven",
        playCount: 10,
        completedCount: 8,
        listenedMs: 7_200_000,
        workCount: 3,
      },
    ];
    const works: TopWorkStat[] = [
      {
        workId: "wrk-sym9",
        title: "Symphony No. 9 in D minor, Op. 125",
        composer: "Ludwig van Beethoven",
        catalogNumber: "Op. 125",
        playCount: 5,
        completedCount: 4,
        listenedMs: 4_200_000,
      },
    ];
    const performers: TopPerformerStat[] = [
      {
        performerId: "prf-karajan",
        name: "Herbert von Karajan",
        role: "conductor",
        playCount: 9,
        completedCount: 7,
        listenedMs: 6_000_000,
      },
    ];

    const wrapper = mount(StatsClassicalTopList, {
      props: {
        composers,
        works,
        performers,
        sort: "duration",
        performerRole: "all",
        loading: false,
      },
      global: {
        plugins: [createTestI18n()],
        stubs: {
          SCard: { template: "<div><slot name='header' /><slot /></div>" },
          SImg: true,
          SLoading: true,
        },
      },
    });

    expect(wrapper.text()).toContain("Ludwig van Beethoven");
    expect(wrapper.text()).toContain("2h");
    expect(wrapper.text()).toContain("Op. 125");
    expect(wrapper.text()).toContain("Herbert von Karajan");

    const conductorBtn = wrapper.findAll("button").find((btn) => btn.text().trim() === "指挥");
    expect(conductorBtn).toBeDefined();
    await conductorBtn!.trigger("click");
    expect(wrapper.emitted("update:performerRole")?.[0]).toEqual(["conductor"]);

    const clickableRows = wrapper.findAll("div.cursor-pointer");
    const workRow = clickableRows.find((el) => el.text().includes("Symphony No. 9"));
    await workRow?.trigger("click");
    expect(routerPushMock).toHaveBeenCalledWith("/work/wrk-sym9");

    const composerRow = clickableRows.find(
      (el) => el.text().includes("Ludwig van Beethoven") && el.text().includes("3 部作品"),
    );
    await composerRow?.trigger("click");
    expect(routerPushMock).toHaveBeenCalledWith("/composer/cmp-beethoven");

    const performerRow = clickableRows.find((el) => el.text().includes("Herbert von Karajan"));
    await performerRow?.trigger("click");
    expect(routerPushMock).toHaveBeenCalledWith("/performer/prf-karajan");
    wrapper.unmount();
  });

  it("renders format distribution donut and switches between library and listening modes", async () => {
    const items: FormatDistributionItem[] = [
      { bucket: "dsd", trackCount: 25, playCount: 12, listenedMs: 7_200_000 },
      { bucket: "hires", trackCount: 25, playCount: 8, listenedMs: 3_600_000 },
      { bucket: "cd", trackCount: 50, playCount: 4, listenedMs: 1_200_000 },
      { bucket: "lossy", trackCount: 0, playCount: 0, listenedMs: 0 },
    ];

    const wrapper = mount(StatsFormatDistribution, {
      props: { items, loading: false },
      global: {
        plugins: [createTestI18n()],
        stubs: {
          SCard: { template: "<div><slot name='header' /><slot /></div>" },
          SLoading: true,
        },
      },
    });

    expect(wrapper.text()).toContain("50%");
    expect(wrapper.text()).toContain("DSD");
    expect(wrapper.text()).toContain("Hi-Res PCM");

    const listeningBtn = wrapper.findAll("button").find((btn) => btn.text().trim() === "聆听时长");
    await listeningBtn!.trigger("click");
    expect(wrapper.text()).toContain("90%");
    wrapper.unmount();
  });
});
