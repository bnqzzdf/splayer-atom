import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import { reactive } from "vue";
import { flushPromises, mount } from "@vue/test-utils";
import { createI18n } from "vue-i18n";
import type { LocalFavoritesSnapshot } from "@shared/types/library";
import type { Track } from "@shared/types/player";
import messages from "@/i18n/locales/zh-CN.json";
import Favorites from "./Favorites.vue";

const mocks = vi.hoisted(() => ({
  isLoggedIn: false,
  routeQuery: {} as Record<string, unknown>,
  routerReplace: vi.fn(),
  routerPush: vi.fn(),
  loadFavorites: vi.fn().mockResolvedValue(undefined),
  loadLikes: vi.fn().mockResolvedValue(undefined),
  watchTracks: vi.fn().mockReturnValue(() => {}),
}));

const libraryState = reactive<{
  revision: number;
  tracks: Track[];
  tracksLoadState: string;
  likedOrderedIds: string[];
  favoritesSnapshot: LocalFavoritesSnapshot | null;
}>({
  revision: 0,
  tracks: [],
  tracksLoadState: "success",
  likedOrderedIds: [],
  favoritesSnapshot: null,
});

vi.mock("vue-router", async () => {
  const actual = await vi.importActual<typeof import("vue-router")>("vue-router");
  return {
    ...actual,
    useRoute: () => ({ query: mocks.routeQuery }),
    useRouter: () => ({ replace: mocks.routerReplace, push: mocks.routerPush }),
  };
});

vi.mock("@/stores/user", () => ({
  useUserStore: () => ({
    get isLoggedIn() {
      return mocks.isLoggedIn;
    },
    likedPlaylistId: null,
    likedPlaylistTracks: [],
    likedPlaylistLoading: false,
    subscribedPlaylists: [],
    albums: [],
    artists: [],
    ensureLikedPlaylist: vi.fn(),
    togglePlaylistSubscribe: vi.fn(),
    toggleAlbumSubscribe: vi.fn(),
    toggleArtistSubscribe: vi.fn(),
  }),
}));

vi.mock("@/stores/library", () => ({
  useLibraryStore: () => ({
    get revision() {
      return libraryState.revision;
    },
    get tracks() {
      return libraryState.tracks;
    },
    get tracksLoadState() {
      return libraryState.tracksLoadState;
    },
    get likedOrderedIds() {
      return libraryState.likedOrderedIds;
    },
    get favoritesSnapshot() {
      return libraryState.favoritesSnapshot;
    },
    loadFavorites: mocks.loadFavorites,
    loadLikes: mocks.loadLikes,
    watchTracks: mocks.watchTracks,
    toggleFavorite: vi.fn(),
    getWorkDetail: vi.fn(),
  }),
}));

vi.mock("@/composables/useFloatingPlayerBar", () => ({
  useFloatingPlayerBar: () => ({ isFloatingBar: false }),
}));

vi.mock("@/core/player", () => ({
  playFrom: vi.fn(),
  playWork: vi.fn(),
}));

const emptySnapshot = (): LocalFavoritesSnapshot => ({
  tracks: [],
  works: [],
  recordings: [],
  composers: [],
  albums: [],
  performers: [],
  items: [],
});

const sampleTrack: Track = {
  id: "track-1",
  source: "local",
  title: "Symphony No. 5: I. Allegro con brio",
  artists: [{ name: "Carlos Kleiber" }],
  album: { id: "alb-1", name: "Beethoven 5 & 7" },
  duration: 440_000,
};

const createTestI18n = () =>
  createI18n({ legacy: false, locale: "zh-CN", messages: { "zh-CN": messages } });

const mountFavorites = async () => {
  const wrapper = mount(Favorites, {
    global: {
      plugins: [createPinia(), createTestI18n()],
      stubs: {
        STabs: {
          props: ["modelValue", "tabs"],
          template: `<div data-testid="s-tabs" :data-active="modelValue">{{ (tabs || []).map(t => t.key + ':' + t.label).join(' | ') }}</div>`,
        },
        SButton: {
          template: "<button v-bind='$attrs' @click='$emit(\"click\", $event)'><slot name='icon' /><slot /></button>",
        },
        STooltip: { template: "<span><slot /></span>" },
        SInput: true,
        SImg: true,
        STag: true,
        SLoading: true,
        CoverList: true,
        SongList: {
          props: ["items"],
          template: `<div data-testid="favorites-song-list" :data-count="(items || []).length">{{ (items || []).map(t => t.title).join(',') }}</div>`,
        },
        IconLucideListMusic: true,
        IconLucideDisc3: true,
        IconLucideUser: true,
        IconLucideFeather: true,
        IconLucideLayers: true,
        IconLucidePlay: true,
        IconLucideUsers: true,
        IconLucideMusic: true,
        IconLucideListChecks: true,
        IconLucideRefreshCw: true,
        IconLucideSearch: true,
        IconMaterialSymbolsFavorite: true,
        IconMaterialSymbolsFavoriteOutline: true,
        IconMaterialSymbolsFavoriteOutlineRounded: true,
      },
    },
  });
  await flushPromises();
  return wrapper;
};

describe("Unified Favorites view", () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    mocks.isLoggedIn = false;
    mocks.routeQuery = {};
    libraryState.tracks = [];
    libraryState.likedOrderedIds = [];
    libraryState.favoritesSnapshot = emptySnapshot();
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it("hides online/local scope switcher when user is logged out", async () => {
    mocks.isLoggedIn = false;
    const wrapper = await mountFavorites();
    expect(wrapper.find('[data-testid="favorites-scope-toggle"]').exists()).toBe(false);
    wrapper.unmount();

    mocks.isLoggedIn = true;
    const loggedInWrapper = await mountFavorites();
    expect(loggedInWrapper.find('[data-testid="favorites-scope-toggle"]').exists()).toBe(true);
    loggedInWrapper.unmount();
  });

  it("auto-selects albums tab when only albums are favorited", async () => {
    libraryState.favoritesSnapshot = {
      ...emptySnapshot(),
      albums: [
        {
          id: "alb-kleiber",
          name: "Beethoven: Symphonies Nos. 5 & 7",
          artist: "Carlos Kleiber",
          trackCount: 8,
          addedAt: 1,
          discCount: 1,
          year: 2010,
        },
      ],
    };

    const wrapper = await mountFavorites();
    const tabs = wrapper.find('[data-testid="s-tabs"]');
    expect(tabs.attributes("data-active")).toBe("albums");
    expect(wrapper.text()).toContain("Beethoven: Symphonies Nos. 5 & 7");
    wrapper.unmount();
  });

  it("auto-selects tracks tab and renders SongList when only local tracks are liked", async () => {
    libraryState.tracks = [sampleTrack];
    libraryState.likedOrderedIds = ["track-1"];

    const wrapper = await mountFavorites();
    const tabs = wrapper.find('[data-testid="s-tabs"]');
    expect(tabs.attributes("data-active")).toBe("tracks");

    const songList = wrapper.find('[data-testid="favorites-song-list"]');
    expect(songList.exists()).toBe(true);
    expect(songList.attributes("data-count")).toBe("1");
    expect(songList.text()).toContain("Symphony No. 5: I. Allegro con brio");
    wrapper.unmount();
  });

  it("defaults online scope to songs and puts playlist tab last", async () => {
    mocks.isLoggedIn = true;
    mocks.routeQuery = { scope: "online" };

    const wrapper = await mountFavorites();
    const tabsList = wrapper.findAll('[data-testid="s-tabs"]');
    const onlineSubTabs = tabsList[1];
    expect(onlineSubTabs?.attributes("data-active")).toBe("songs");
    expect(onlineSubTabs?.text()).toBe("songs:单曲 | album:专辑 | artist:歌手 | playlist:歌单");
    wrapper.unmount();
  });
});
