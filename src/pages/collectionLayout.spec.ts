import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { createPinia, setActivePinia } from "pinia";
import { ref } from "vue";
import { flushPromises, mount } from "@vue/test-utils";
import { createI18n } from "vue-i18n";
import type { AlbumClassicalDetail } from "@shared/types/library";
import type { Track } from "@shared/types/player";
import messages from "@/i18n/locales/zh-CN.json";
import Collection from "./Collection.vue";
import SVirtualList from "@/components/ui/SVirtualList.vue";

const mocks = vi.hoisted(() => ({
  isMobile: false,
  routerPush: vi.fn(),
  loadCollection: vi.fn(),
  getAlbumClassical: vi.fn(),
  loadFavorites: vi.fn().mockResolvedValue(undefined),
  isFavorite: vi.fn().mockReturnValue(false),
}));

vi.mock("@/stores/theme", () => ({
  useThemeStore: () => ({ coverColor: null }),
}));

vi.mock("@/utils/color", () => ({
  extractColorFromUrl: vi.fn(),
  hexToRgb: vi.fn(),
}));

vi.mock("@/core/player", () => ({
  playFrom: vi.fn(),
  insertManyToQueue: vi.fn().mockReturnValue(0),
  playWork: vi.fn(),
}));

vi.mock("vue-router", async () => {
  const actual = await vi.importActual<typeof import("vue-router")>("vue-router");
  return {
    ...actual,
    useRoute: () => ({
      params: { source: "local", type: "album", id: "album%3Aargerich" },
      query: {},
    }),
    useRouter: () => ({
      push: mocks.routerPush,
      back: vi.fn(),
      replace: vi.fn(),
    }),
  };
});

vi.mock("@/composables/useResponsiveLayout", () => ({
  useResponsiveLayout: () => ({
    isMobile: ref(mocks.isMobile),
    isTablet: ref(false),
    isDesktop: ref(!mocks.isMobile),
    isCompact: ref(mocks.isMobile),
  }),
}));

vi.mock("@/services/collection", () => ({
  loadCollection: mocks.loadCollection,
}));

vi.mock("@/stores/library", () => ({
  useLibraryStore: () => ({
    revision: 0,
    getAlbumClassical: mocks.getAlbumClassical,
    loadFavorites: mocks.loadFavorites,
    isFavorite: mocks.isFavorite,
    toggleFavorite: vi.fn().mockResolvedValue(true),
  }),
}));

vi.mock("@/stores/playlist", () => ({
  usePlaylistStore: () => ({
    getDetail: vi.fn().mockResolvedValue(null),
    reorderPlaylist: vi.fn().mockResolvedValue(null),
  }),
}));

vi.mock("@/composables/collection/useCollectionSubscribe", () => ({
  useCollectionSubscribe: () => ({
    available: ref(false),
    isSubscribed: ref(false),
    busy: ref(false),
    toggle: vi.fn(),
  }),
}));

vi.mock("@/composables/collection/usePlaylistManage", () => ({
  usePlaylistManage: () => ({
    canManage: ref(false),
    editOpen: ref(false),
    editTitle: ref(""),
    editDescription: ref(""),
    submitting: ref(false),
    deleteOpen: ref(false),
    deleting: ref(false),
    openEdit: vi.fn(),
    openDelete: vi.fn(),
    saveEdit: vi.fn(),
    confirmDelete: vi.fn(),
  }),
}));

const sampleTracks: Track[] = [
  {
    id: "t1",
    source: "local",
    title: "Adagio & Allegro, Op. 70: I. Adagio",
    artists: [{ name: "Martha Argerich" }, { name: "Mstislav Rostropovich" }],
    album: { id: "album:argerich", name: "Argerich A-Z", year: 2026 },
    duration: 493_000,
    disc: 1,
    track: 1,
    composer: "Robert Schumann",
    workId: "wk:op70",
    workTitle: "Adagio & Allegro in A-Flat Major, Op. 70",
    quality: { codec: "alac", bitsPerSample: 16, sampleRate: 44_100, bitRate: 900_000, channels: 2 },
  },
  {
    id: "t2",
    source: "local",
    title: "Adagio & Allegro, Op. 70: II. Rasch und feurig",
    artists: [{ name: "Martha Argerich" }, { name: "Mischa Maisky" }],
    album: { id: "album:argerich", name: "Argerich A-Z", year: 2026 },
    duration: 278_000,
    disc: 1,
    track: 2,
    composer: "Robert Schumann",
    workId: "wk:op70",
    workTitle: "Adagio & Allegro in A-Flat Major, Op. 70",
    quality: { codec: "alac", bitsPerSample: 16, sampleRate: 44_100, bitRate: 900_000, channels: 2 },
  },
];

const sampleClassicalDetail: AlbumClassicalDetail = {
  albumId: "album:argerich",
  discSubtitles: {},
  discs: [{ disc: 1, trackCount: 2, durationMs: 771_000 }],
  works: [
    {
      id: "wk:op70_d1_1",
      workId: "wk:op70",
      composer: "Robert Schumann",
      title: "Adagio & Allegro in A-Flat Major, Op. 70",
      disc: 1,
      trackIds: ["t1", "t2"],
      durationMs: 771_000,
      source: "tag",
    },
  ],
  hasClassicalGrouping: true,
  yearRange: "2026",
  formats: ["ALAC 16bit/44.1kHz"],
  boxSetId: "box:argerich",
  boxSetTitle: "Argerich — Complete Recordings",
  boxSetDiscOrder: 8,
  materials: [
    {
      id: "m1",
      albumId: "album:argerich",
      path: "/music/booklet.pdf",
      name: "booklet.pdf",
      kind: "booklet_pdf",
      tier: "primary",
      size: 1024,
      mtime: 1,
    },
  ],
};

const createTestI18n = () =>
  createI18n({ legacy: false, locale: "zh-CN", messages: { "zh-CN": messages } });

const songListStub = {
  props: ["groupByWork", "scrollableHeader", "items"],
  template: `
    <div data-testid="song-list-stub" :data-scrollable-header="String(scrollableHeader)" :data-group-by-work="String(groupByWork)">
      <div data-testid="stub-scroll-header"><slot name="scrollHeader" /></div>
      <div data-testid="stub-top-info"><slot name="topInfo" /></div>
      <div data-testid="stub-header-actions"><slot name="headerActions" /></div>
    </div>
  `,
};

const mountCollection = async () => {
  const wrapper = mount(Collection, {
    global: {
      plugins: [createPinia(), createTestI18n()],
      stubs: {
        SongList: songListStub,
        MaterialViewerDialog: true,
        ClassicalMetadataEditorDialog: true,
        PlaylistEditDialog: true,
        SImg: true,
        SButton: {
          template: "<button v-bind='$attrs' @click='$emit(\"click\", $event)'><slot name='icon' /><slot /></button>",
        },
        STag: { template: "<span><slot /></span>" },
        SInput: {
          props: ["modelValue", "placeholder"],
          template: "<input data-testid='collection-search-input' :value='modelValue' :placeholder='placeholder' />",
        },
        SPopover: {
          template: "<div><slot name='trigger' /><slot /></div>",
        },
        SDropdownMenu: {
          props: ["items"],
          template: `<div data-testid="dropdown-menu" :data-keys="(items || []).map(i => i.key).join(',')"><slot name="trigger" /></div>`,
        },
        STooltip: {
          props: ["content"],
          template: `<span class="tooltip-stub" :data-tooltip="content"><slot /></span>`,
        },
        SDialog: true,
        SDrawer: true,
        SFormItem: true,
        SLoading: true,
        IconLucidePackage: true,
        IconLucideChevronRight: true,
        IconLucideChevronLeft: true,
        IconLucideDisc3: true,
        IconLucidePlay: true,
        IconLucideListEnd: true,
        IconLucideDownload: true,
        IconLucideBookOpen: true,
        IconLucideListChecks: true,
        IconLucideFolderOpen: true,
        IconCopy: true,
        IconLucideEllipsis: true,
        IconLucideSearch: true,
        IconLucideLayers: true,
        IconLucideList: true,
        IconLucideTriangleAlert: true,
        IconLucideRefreshCw: true,
        IconLucideMusic: true,
        IconMaterialSymbolsFavoriteRounded: true,
        IconMaterialSymbolsFavoriteOutlineRounded: true,
      },
    },
  });
  await flushPromises();
  return wrapper;
};

describe("Collection desktop & mobile responsive header layout", () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    mocks.loadCollection.mockImplementation(
      async (_source: string, _type: string, _id: string, opts: { onUpdate: (c: unknown) => void }) => {
        opts.onUpdate({
          id: "album:argerich",
          source: "local",
          type: "album",
          title: "Argerich A-Z: Schumann – Tchaikovsky",
          artists: [
            { name: "Martha Argerich" },
            { name: "Mstislav Rostropovich" },
            { name: "Mischa Maisky" },
            { name: "Gidon Kremer" },
          ],
          tracks: sampleTracks,
          trackCount: sampleTracks.length,
        });
      },
    );
    mocks.getAlbumClassical.mockResolvedValue({ success: true, data: sampleClassicalDetail });
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it("keeps a single root element so RouterView out-in Transition never stalls", async () => {
    const src = readFileSync(path.resolve(process.cwd(), "src/pages/Collection.vue"), "utf8");
    const templateMatch = src.match(/<template>\s*([\s\S]*?)<\/template>/);
    expect(templateMatch?.[1].trimStart().startsWith('<div class="flex flex-col h-full">')).toBe(
      true,
    );
    const wrapper = await mountCollection();
    expect(wrapper.element.nodeType).toBe(1);
    wrapper.unmount();
  });

  it("keeps playAll as sole text pill, exposes non-write icon buttons with tooltips, and places controls in headerActions on desktop", async () => {
    mocks.isMobile = false;
    const wrapper = await mountCollection();

    const actionBar = wrapper.find('[data-testid="collection-desktop-actions"]');
    expect(actionBar.exists()).toBe(true);
    expect(actionBar.classes()).toContain("sm:mt-4");
    expect(actionBar.classes()).not.toContain("sm:mt-auto");
    expect(actionBar.text()).toContain("播放全部");
    expect(actionBar.text()).not.toContain("添加到队列");
    expect(actionBar.text()).not.toContain("收藏");
    expect(actionBar.text()).not.toContain("册页 / 资料");
    expect(actionBar.text()).not.toContain("批量管理");
    expect(actionBar.text()).not.toContain("编辑古典元数据");
    expect(actionBar.text()).not.toContain("MusicBrainz 识别");
    expect(actionBar.text()).not.toContain("打开所在文件夹");

    expect(actionBar.find('[data-testid="collection-queue-btn"]').attributes("aria-label")).toBe(
      "添加到队列",
    );
    expect(actionBar.find('[data-testid="collection-favorite-btn"]').attributes("aria-label")).toBe(
      "收藏",
    );
    expect(actionBar.find('[data-testid="collection-batch-btn"]').attributes("aria-label")).toBe(
      "批量管理",
    );
    expect(actionBar.find('[data-testid="collection-folder-btn"]').attributes("aria-label")).toBe(
      "打开所在文件夹",
    );
    expect(actionBar.find('[data-testid="collection-copy-title-btn"]').attributes("aria-label")).toBe(
      "复制专辑名称",
    );

    const tooltipTexts = actionBar
      .findAll(".tooltip-stub")
      .map((node) => node.attributes("data-tooltip"));
    expect(tooltipTexts).toEqual(
      expect.arrayContaining([
        "添加到队列",
        "收藏",
        "册页",
        "批量管理",
        "打开所在文件夹",
        "复制专辑名称",
        "更多",
      ]),
    );

    const bookletBtn = actionBar.find('[data-testid="collection-booklet-btn"]');
    expect(bookletBtn.exists()).toBe(true);
    expect(bookletBtn.attributes("aria-label")).toBe("册页");
    expect(bookletBtn.text().trim()).toBe("1");

    const orderedTestIds = actionBar
      .findAll("[data-testid]")
      .map((node) => node.attributes("data-testid"));
    expect(orderedTestIds.indexOf("collection-copy-title-btn")).toBeLessThan(
      orderedTestIds.indexOf("collection-favorite-btn"),
    );
    expect(orderedTestIds.indexOf("collection-favorite-btn")).toBeLessThan(
      orderedTestIds.indexOf("collection-booklet-btn"),
    );

    const moreMenu = actionBar.find('[data-testid="dropdown-menu"]');
    const desktopKeys = moreMenu.attributes("data-keys")?.split(",") ?? [];
    expect(desktopKeys).toContain("editClassicalMetadata");
    expect(desktopKeys).toContain("musicbrainzIdentify");
    expect(desktopKeys).not.toContain("batchManage");
    expect(desktopKeys).not.toContain("openContainingFolder");
    expect(desktopKeys).not.toContain("copyTitle");

    const songList = wrapper.find('[data-testid="song-list-stub"]');
    expect(songList.attributes("data-scrollable-header")).toBe("false");
    expect(songList.attributes("data-group-by-work")).toBe("true");

    const headerActions = songList.find('[data-testid="stub-header-actions"]');
    const segmented = headerActions.find('[data-testid="collection-view-mode"]');
    expect(segmented.exists()).toBe(true);
    expect(headerActions.find('[data-testid="collection-search-input"]').exists()).toBe(true);
    expect(songList.find('[data-testid="stub-top-info"]').text()).toBe("");

    await wrapper.find('[data-testid="view-mode-track"]').trigger("click");
    expect(songList.attributes("data-group-by-work")).toBe("false");
    await wrapper.find('[data-testid="view-mode-work"]').trigger("click");
    expect(songList.attributes("data-group-by-work")).toBe("true");

    wrapper.unmount();
  });

  it("renders compact single-line artists, spaced meta strip, and topInfo controls inside mobile scrollHeader", async () => {
    mocks.isMobile = true;
    const wrapper = await mountCollection();

    expect(wrapper.find('[data-testid="collection-desktop-actions"]').exists()).toBe(false);
    const songList = wrapper.find('[data-testid="song-list-stub"]');
    expect(songList.attributes("data-scrollable-header")).toBe("true");

    const mobileHeader = songList.find('[data-testid="collection-mobile-header"]');
    expect(mobileHeader.exists()).toBe(true);
    expect(mobileHeader.text()).toContain("Argerich A-Z: Schumann – Tchaikovsky");
    expect(mobileHeader.text()).toContain("播放全部");
    expect(mobileHeader.text()).toContain("+3 位");

    const mobileMeta = mobileHeader.find('[data-testid="collection-mobile-meta"]');
    expect(mobileMeta.exists()).toBe(true);
    expect(mobileMeta.classes()).toContain("gap-2");
    expect(mobileMeta.text()).toContain("ALAC 16bit/44.1kHz");
    expect(mobileMeta.text()).toContain("Argerich — Complete Recordings");

    const topInfo = songList.find('[data-testid="stub-top-info"]');
    expect(topInfo.find('[data-testid="collection-view-mode"]').exists()).toBe(true);
    expect(topInfo.find('[data-testid="collection-search-input"]').exists()).toBe(true);
    expect(songList.find('[data-testid="stub-header-actions"]').text()).toBe("");

    wrapper.unmount();
  });
});

describe("SVirtualList scrollHeader & stickyHeader slots", () => {
  it("renders scrollHeader and stickyHeader even when filtered items become empty", () => {
    const wrapper = mount(SVirtualList, {
      props: {
        items: [],
        itemHeight: 56,
        keepHeaderOnEmpty: true,
      },
      slots: {
        scrollHeader: "<div data-testid='vh-scroll-header'>Album Header</div>",
        stickyHeader: "<div data-testid='vh-sticky-header'>Sticky Controls</div>",
        empty: "<div data-testid='vh-empty'>Empty</div>",
      },
    });

    expect(wrapper.find('[data-testid="vh-scroll-header"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="vh-sticky-header"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="vh-empty"]').exists()).toBe(true);
    wrapper.unmount();
  });
});
