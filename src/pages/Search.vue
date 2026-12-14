<script setup lang="ts">
defineOptions({ name: "SearchPage" });

import type { AlbumSummary, ComposerSummary, WorkSummary } from "@shared/types/library";
import type { Track } from "@shared/types/player";
import { PLATFORM_SHORT_NAME, type Platform } from "@shared/types/platform";
import type { CoverItem } from "@/types/artist";
import { searchSongs, searchAlbums, searchArtists, searchPlaylists } from "@/apis/search";
import SongList from "@/components/list/SongList.vue";
import CoverList from "@/components/list/CoverList.vue";
import StreamingLoginDialog from "@/components/modals/StreamingLoginDialog.vue";
import IconLucideLogIn from "~icons/lucide/log-in";
import IconLucideFeather from "~icons/lucide/feather";
import IconLucideLayers from "~icons/lucide/layers";
import IconLucideChevronRight from "~icons/lucide/chevron-right";
import { useStatusStore } from "@/stores/status";
import {
  isOnlineSearchPlatform,
  type SearchSource,
  useSearchSources,
} from "@/composables/useSearchSources";
import { navigateToAlbum, navigateToArtist, navigateToPlaylist } from "@/utils/navigate";
import { libraryClient } from "@/core/libraryClient";

const { t } = useI18n();
const route = useRoute();
const router = useRouter();
const status = useStatusStore();
const {
  sourceTabs,
  availableSourceKeys,
  hasMultipleSources,
  resolveAvailableSource,
  providerSessions,
  coreCapabilities,
  streaming,
} = useSearchSources();

type TabKey = "works" | "composers" | "songs" | "albums" | "artists" | "playlists";

const LOCAL_TAB_KEYS: readonly TabKey[] = ["works", "composers", "albums", "songs"];
const REMOTE_TAB_KEYS: readonly TabKey[] = ["songs", "albums", "artists", "playlists"];

const PAGE_SIZE = 50;

const activeTab = ref<TabKey>("works");

const keyword = ref("");
const searchSource = ref<SearchSource>("local");

const tabs = computed(() => {
  if (searchSource.value === "local") {
    return [
      { key: "works", label: t("search.tabs.works") },
      { key: "composers", label: t("search.tabs.composers") },
      { key: "albums", label: t("search.tabs.albums") },
      { key: "songs", label: t("search.tabs.tracks") },
    ];
  }
  return [
    { key: "songs", label: t("search.tabs.songs") },
    { key: "albums", label: t("search.tabs.albums") },
    { key: "artists", label: t("search.tabs.artists") },
    { key: "playlists", label: t("search.tabs.playlists") },
  ];
});

interface TabState<T> {
  items: T[];
  total: number;
  hasMore: boolean;
  loaded: boolean;
  loading: boolean;
  loadingMore: boolean;
}

const createState = <T,>(): TabState<T> => ({
  items: [],
  total: 0,
  hasMore: false,
  loaded: false,
  loading: false,
  loadingMore: false,
});

const states = reactive({
  works: createState<WorkSummary>(),
  composers: createState<ComposerSummary>(),
  songs: createState<Track>(),
  albums: createState<CoverItem>(),
  artists: createState<CoverItem>(),
  playlists: createState<CoverItem>(),
});

const error = ref("");
let searchGeneration = 0;

const fetchers = {
  songs: searchSongs,
  albums: searchAlbums,
  artists: searchArtists,
  playlists: searchPlaylists,
} as const;

const fetchTab = async (tab: TabKey, append: boolean): Promise<void> => {
  if (!keyword.value) return;
  const state = states[tab];
  if (append) {
    if (!state.loaded || state.loadingMore || !state.hasMore) return;
    state.loadingMore = true;
  } else {
    if (state.loading) return;
    state.loading = true;
  }
  error.value = "";
  const generation = searchGeneration;
  const requestSource = searchSource.value;
  const requestKeyword = keyword.value;
  try {
    const offset = append ? state.items.length : 0;
    let result: { items: Array<Track | CoverItem | WorkSummary | ComposerSummary>; total: number; hasMore: boolean };
    if (requestSource === "local") {
      let all: Array<Track | CoverItem | WorkSummary | ComposerSummary>;
      if (tab === "works") {
        const response = await libraryClient.getWorks?.({ q: requestKeyword });
        if (response && !response.success) throw new Error(response.error ?? "LOCAL_SEARCH_FAILED");
        all = response?.data ?? [];
      } else if (tab === "composers") {
        const response = await libraryClient.getComposers?.({ q: requestKeyword });
        if (response && !response.success) throw new Error(response.error ?? "LOCAL_SEARCH_FAILED");
        all = response?.data ?? [];
      } else if (tab === "songs") {
        const response = await libraryClient.searchTracks(requestKeyword);
        if (!response.success) throw new Error(response.error ?? "LOCAL_SEARCH_FAILED");
        all = response.data ?? [];
      } else if (tab === "albums") {
        const response = await libraryClient.getAlbums({ q: requestKeyword });
        if (!response.success) throw new Error(response.error ?? "LOCAL_SEARCH_FAILED");
        all = (response.data ?? []).map((album: AlbumSummary) => ({
          id: album.id,
          title: album.name,
          cover: album.cover,
          subtitle: album.artist,
          trackCount: album.trackCount,
        }));
      } else {
        all = [];
      }
      const items = all.slice(offset, offset + PAGE_SIZE);
      result = { items, total: all.length, hasMore: offset + items.length < all.length };
    } else if (requestSource === "streaming") {
      const response = await streaming.search(requestKeyword);
      let all: Array<Track | CoverItem>;
      if (tab === "songs") {
        all = response.songs;
      } else if (tab === "albums") {
        all = response.albums.map((album) => ({
          id: album.id ?? album.name,
          title: album.name,
          subtitle: album.artist,
          cover: album.cover,
          trackCount: album.trackCount ?? 0,
        }));
      } else if (tab === "artists") {
        all = response.artists.map((artist) => ({
          id: artist.id ?? artist.name,
          title: artist.name,
          cover: artist.avatar,
          trackCount: artist.albumCount ?? 0,
        }));
      } else {
        all = response.playlists.map((playlist) => ({
          id: playlist.id ?? playlist.name,
          title: playlist.name,
          subtitle: playlist.description,
          cover: playlist.cover,
          trackCount: playlist.trackCount ?? 0,
        }));
      }
      const items = all.slice(offset, offset + PAGE_SIZE);
      result = { items, total: all.length, hasMore: offset + items.length < all.length };
    } else {
      const remoteTab = tab === "works" || tab === "composers" ? "songs" : tab;
      result = await (fetchers[remoteTab] as typeof searchSongs)(
        requestSource,
        requestKeyword,
        offset,
        PAGE_SIZE,
      );
    }
    if (
      generation !== searchGeneration ||
      requestSource !== searchSource.value ||
      requestKeyword !== keyword.value
    ) {
      return;
    }
    const items = result.items.map((item) => markRaw(item));
    if (append) {
      (state.items as Track[]).push(...(items as Track[]));
    } else {
      state.items = items as Track[];
    }
    state.total = result.total;
    state.hasMore = result.hasMore;
    state.loaded = true;
  } catch (err) {
    if (generation === searchGeneration) {
      error.value = err instanceof Error ? err.message : String(err);
    }
  } finally {
    if (generation === searchGeneration) {
      state.loading = false;
      state.loadingMore = false;
    }
  }
};

const resetStates = (): void => {
  searchGeneration++;
  (Object.keys(states) as TabKey[]).forEach((tab) => {
    states[tab].items = [];
    states[tab].total = 0;
    states[tab].hasMore = false;
    states[tab].loaded = false;
    states[tab].loading = false;
    states[tab].loadingMore = false;
  });
  error.value = "";
};

let lastLoadedKeyword = "";
let lastLoadedSource = searchSource.value;
let lastLoadedStreamingServerId = streaming.activeServerId;

const syncFromRoute = (): void => {
  if (route.name !== "search") return;
  const q = typeof route.query.q === "string" ? route.query.q.trim() : "";
  const candidateSource =
    route.query.source !== undefined ? route.query.source : status.searchSource;

  // 等待会话状态初次水合完成后再裁决在线平台是否回退本机，避免刷新时过早改写 URL
  if (
    typeof candidateSource === "string" &&
    (candidateSource as SearchSource) !== "local" &&
    (candidateSource as SearchSource) !== "streaming" &&
    isOnlineSearchPlatform(candidateSource as SearchSource) &&
    coreCapabilities.supportsPlatform(candidateSource as Platform) &&
    !providerSessions.initialized
  ) {
    return;
  }

  const resolvedSource = resolveAvailableSource(candidateSource);
  searchSource.value = resolvedSource;
  status.searchSource = resolvedSource;
  if (isOnlineSearchPlatform(resolvedSource)) {
    status.searchPlatform = resolvedSource;
  }

  const allowedTabs = resolvedSource === "local" ? LOCAL_TAB_KEYS : REMOTE_TAB_KEYS;
  const fallbackTab: TabKey = resolvedSource === "local" ? "works" : "songs";
  const rawTab = typeof route.query.tab === "string" ? (route.query.tab as TabKey) : undefined;
  const tab: TabKey = rawTab && allowedTabs.includes(rawTab) ? rawTab : fallbackTab;

  if (route.query.source !== resolvedSource || route.query.tab !== tab) {
    void router.replace({ query: { ...route.query, source: resolvedSource, tab } });
  }

  activeTab.value = tab;
  keyword.value = q;

  const keywordChanged = q !== lastLoadedKeyword;
  const sourceChanged = searchSource.value !== lastLoadedSource;
  const streamingServerChanged =
    searchSource.value === "streaming" && streaming.activeServerId !== lastLoadedStreamingServerId;

  if (keywordChanged || sourceChanged || streamingServerChanged) {
    lastLoadedKeyword = q;
    lastLoadedSource = searchSource.value;
    lastLoadedStreamingServerId = streaming.activeServerId;
    resetStates();
    if (q) fetchTab(tab, false);
  } else if (q && !states[tab].loaded) {
    fetchTab(tab, false);
  }
};

watch(
  () => [
    route.name,
    route.query.q,
    route.query.tab,
    route.query.source,
    availableSourceKeys.value,
    providerSessions.initialized,
    streaming.activeServerId,
  ],
  syncFromRoute,
  { immediate: true },
);

const onTabSwitch = (key: string): void => {
  void router.replace({ query: { ...route.query, source: searchSource.value, tab: key } });
};

const onPlatformSwitch = (key: string): void => {
  const next = resolveAvailableSource(key);
  status.searchSource = next;
  if (isOnlineSearchPlatform(next)) {
    status.searchPlatform = next;
  }
  const allowedTabs = next === "local" ? LOCAL_TAB_KEYS : REMOTE_TAB_KEYS;
  const nextTab: TabKey = allowedTabs.includes(activeTab.value)
    ? activeTab.value
    : next === "local"
      ? "works"
      : "songs";
  void router.replace({ query: { ...route.query, source: next, tab: nextTab } });
};

const openWork = (work: WorkSummary): void => {
  void router.push({ name: "work-detail", params: { id: work.id } });
};

const openComposer = (composerId: string): void => {
  void router.push({ name: "composer-detail", params: { id: composerId } });
};

const onRetry = (): void => {
  error.value = "";
  fetchTab(activeTab.value, false);
};

const onReachBottom = (tab: TabKey): void => {
  fetchTab(tab, true);
};

const isInitialLoading = computed(() => {
  const state = states[activeTab.value];
  return state.loading && !state.loaded;
});

const isEmptyResult = computed(() => {
  const state = states[activeTab.value];
  return state.loaded && state.items.length === 0;
});

const isAuthError = computed(() => {
  if (searchSource.value === "local" || searchSource.value === "streaming") return false;
  if (!error.value) return false;
  const lower = error.value.toLowerCase();
  return (
    lower.includes("not logged in") ||
    lower.includes("未登录") ||
    lower.includes("authentication") ||
    lower.includes("unauthorized") ||
    lower.includes("auth error") ||
    lower.includes("401")
  );
});

const loginDialogOpen = ref(false);
const loginDialogTab = ref<Platform>("netease");

const openLoginModal = (): void => {
  loginDialogTab.value = status.searchPlatform;
  loginDialogOpen.value = true;
};

const onLoginDialogClose = (open: boolean): void => {
  if (!open) {
    onRetry();
  }
};
</script>

<template>
  <div class="flex flex-col h-full">

    <div class="shrink-0 px-5 pb-2">
      <div class="mt-2 mb-4 flex flex-col sm:flex-row sm:items-end justify-between gap-3 sm:gap-4">
        <h1 class="min-w-0 flex items-baseline pr-3">
          <span class="min-w-0 truncate text-3xl font-bold text-on-surface">
            {{ keyword || t("search.title") }}
          </span>
          <span
            v-if="keyword"
            class="ml-2 shrink-0 whitespace-nowrap font-medium text-lg text-on-surface-variant/60"
          >
            {{ t("search.titleSuffix") }}
          </span>
        </h1>

        <div
          v-if="hasMultipleSources"
          class="w-full sm:w-auto shrink-0 max-w-full overflow-x-auto"
        >
          <div class="inline-block min-w-52">
            <STabs
              :model-value="searchSource"
              :tabs="sourceTabs"
              type="segment"
              size="small"
              round
              @update:model-value="onPlatformSwitch"
            />
          </div>
        </div>
      </div>
      <STabs :model-value="activeTab" :tabs="tabs" @update:model-value="onTabSwitch" />
    </div>

    <div v-if="!keyword" class="flex-1 flex items-center justify-center">
      <div class="text-center text-on-surface-variant/60">
        <IconLucideSearch class="size-14 mx-auto mb-4 opacity-30" />
        <div class="text-sm">{{ t("search.emptyKeyword") }}</div>
      </div>
    </div>

    <div v-else-if="isAuthError" class="flex-1 flex items-center justify-center px-6">
      <div class="text-center flex flex-col items-center max-w-sm">
        <div
          class="size-16 rounded-2xl bg-primary/10 text-primary flex items-center justify-center mb-4"
        >
          <IconLucideLogIn class="size-8" />
        </div>
        <div class="text-base font-semibold text-on-surface mb-1">
          {{ PLATFORM_SHORT_NAME[status.searchPlatform] }} 尚未登录
        </div>
        <div class="text-xs text-on-surface-variant/80 mb-5 leading-relaxed">
          {{
            status.searchPlatform === "tidal"
              ? "搜索与播放 TIDAL 曲目需要先绑定授权您的 TIDAL 账号"
              : "搜索与播放该平台曲目需要先登录账号"
          }}
        </div>
        <div class="flex items-center gap-3">
          <SButton type="primary" size="medium" @click="openLoginModal">
            <template #icon><IconLucideLogIn class="size-4" /></template>
            登录 {{ PLATFORM_SHORT_NAME[status.searchPlatform] }}
          </SButton>
          <SButton variant="secondary" size="medium" @click="onRetry">
            <template #icon><IconLucideRotateCw class="size-4" /></template>
            {{ t("common.retry") }}
          </SButton>
        </div>
      </div>
    </div>

    <div v-else-if="error" class="flex-1 flex items-center justify-center px-6">
      <div class="text-center flex flex-col items-center">
        <div class="text-red-500/85 mb-4">
          <IconLucideTriangleAlert class="size-14 mx-auto mb-3 opacity-50" />
          <div class="text-sm font-medium mb-1">{{ t("search.errorTitle") }}</div>
          <div class="text-xs opacity-80 break-all max-w-xs">{{ error }}</div>
        </div>
        <SButton
          variant="secondary"
          size="small"
          :loading="states[activeTab].loading"
          @click="onRetry"
        >
          <template #icon>
            <IconLucideRotateCw class="size-3.5" />
          </template>
          {{ t("common.retry") }}
        </SButton>
      </div>
    </div>

    <div v-else-if="isInitialLoading" class="flex-1 flex items-center justify-center">
      <div class="text-center text-on-surface-variant/60">
        <SLoading class="text-4xl text-primary/70 mb-4 mx-auto block" />
        <div class="text-sm">{{ t("common.loading") }}</div>
      </div>
    </div>

    <div v-else-if="isEmptyResult" class="flex-1 flex items-center justify-center">
      <div class="text-center text-on-surface-variant/60">
        <IconLucideSearchX class="size-14 mx-auto mb-4 opacity-30" />
        <div class="text-sm mb-1">{{ t("search.noResults") }}</div>
        <div class="text-xs opacity-70">{{ t("search.noResultsHint") }}</div>
      </div>
    </div>

    <div v-else class="flex-1 min-h-0">
      <div
        v-if="activeTab === 'works'"
        class="h-full overflow-y-auto px-5 pt-2 pb-8 flex flex-col gap-2.5"
      >
        <div
          v-for="work in states.works.items"
          :key="work.id"
          role="button"
          tabindex="0"
          class="group flex cursor-pointer items-center gap-3.5 rounded-2xl border border-solid border-primary/12 bg-surface-panel px-4 py-3 text-left transition-all hover:border-primary/35 hover:bg-primary/6"
          @click="openWork(work)"
          @keydown.enter="openWork(work)"
        >
          <SImg
            v-if="work.cover"
            :src="work.cover"
            :alt="work.title"
            class="size-14 shrink-0 rounded-xl"
          />
          <div
            v-else
            class="flex size-14 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary"
          >
            <IconLucideLayers class="size-6 opacity-75" />
          </div>
          <div class="min-w-0 flex-1">
            <div class="flex flex-wrap items-center gap-1.5">
              <button
                v-if="work.composerName && work.composerId"
                type="button"
                class="text-xs font-semibold text-primary hover:underline"
                @click.stop="openComposer(work.composerId)"
              >
                {{ work.composerName }}
              </button>
              <span v-else-if="work.composerName" class="text-xs font-semibold text-primary">
                {{ work.composerName }}
              </span>
              <STag v-if="work.catalogNumber" type="primary" size="small" round>
                {{ work.catalogNumber }}
              </STag>
              <STag type="default" size="small" round>
                {{ t("classical.works.recordingsBadge", { count: work.recordingCount }) }}
              </STag>
              <STag type="default" size="small" round>
                {{ t("classical.movementsCount", { count: work.trackCount }) }}
              </STag>
            </div>
            <div
              class="mt-1 line-clamp-2 break-words text-sm sm:text-base font-semibold leading-snug text-on-surface group-hover:text-primary"
            >
              {{ work.title }}
            </div>
            <div
              v-if="work.conductors.length || work.ensembles.length"
              class="mt-1 truncate text-xs text-on-surface-variant/65"
            >
              {{ [...work.conductors.slice(0, 3), ...work.ensembles.slice(0, 2)].join(" · ") }}
            </div>
          </div>
          <IconLucideChevronRight
            class="size-4 shrink-0 text-on-surface-variant/35 group-hover:text-primary"
          />
        </div>
        <div v-if="states.works.hasMore" class="pt-2 flex justify-center">
          <SButton
            variant="secondary"
            size="small"
            :loading="states.works.loadingMore"
            @click="onReachBottom('works')"
          >
            {{ t("common.loadMore") }}
          </SButton>
        </div>
      </div>

      <div
        v-else-if="activeTab === 'composers'"
        class="h-full overflow-y-auto px-5 pt-2 pb-8"
      >
        <div class="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          <button
            v-for="composer in states.composers.items"
            :key="composer.id"
            type="button"
            class="group flex items-center gap-3.5 rounded-2xl border border-solid border-primary/12 bg-surface-panel p-3.5 text-left transition-all duration-200 hover:border-primary/35 hover:bg-primary/6"
            @click="openComposer(composer.id)"
          >
            <div
              class="relative flex size-16 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-primary/10 text-primary"
            >
              <SImg
                v-if="composer.cover"
                :src="composer.cover"
                :alt="composer.name"
                class="size-full transition-transform duration-300 group-hover:scale-105"
              />
              <IconLucideFeather v-else class="size-7 opacity-75" />
            </div>
            <div class="min-w-0 flex-1">
              <div
                class="line-clamp-2 break-words text-base font-semibold leading-snug text-on-surface group-hover:text-primary"
              >
                {{ composer.name }}
              </div>
              <div v-if="composer.period" class="mt-1">
                <span class="rounded bg-on-surface/7 px-1.5 py-0.5 text-[11px] text-on-surface-variant/75">
                  {{ composer.period }}
                </span>
              </div>
              <div class="mt-1.5 truncate text-xs tabular-nums text-on-surface-variant/55">
                {{ t("classical.composers.worksCount", { count: composer.workCount }) }}
                · {{ t("classical.composers.albumsCount", { count: composer.albumCount }) }}
              </div>
            </div>
          </button>
        </div>
        <div v-if="states.composers.hasMore" class="pt-4 flex justify-center">
          <SButton
            variant="secondary"
            size="small"
            :loading="states.composers.loadingMore"
            @click="onReachBottom('composers')"
          >
            {{ t("common.loadMore") }}
          </SButton>
        </div>
      </div>

      <SongList
        v-else-if="activeTab === 'songs'"
        :items="states.songs.items"
        :source="searchSource"
        :show-size="false"
        :has-more="states.songs.hasMore"
        :loading-more="states.songs.loadingMore"
        @reach-bottom="onReachBottom('songs')"
      />
      <CoverList
        v-else-if="activeTab === 'albums'"
        :items="states.albums.items"
        :padding-x="20"
        :padding-top="8"
        :padding-bottom="20"
        :has-more="states.albums.hasMore"
        :loading-more="states.albums.loadingMore"
        @click="(item) => navigateToAlbum(item.title, { source: searchSource, albumId: item.id })"
        @reach-bottom="onReachBottom('albums')"
      />
      <CoverList
        v-else-if="activeTab === 'artists'"
        :items="states.artists.items"
        type="artist"
        :min-size="120"
        :padding-x="20"
        :padding-top="8"
        :padding-bottom="20"
        :has-more="states.artists.hasMore"
        :loading-more="states.artists.loadingMore"
        @click="(item) => navigateToArtist(item.title, { source: searchSource, artistId: item.id })"
        @reach-bottom="onReachBottom('artists')"
      />
      <CoverList
        v-else
        :items="states.playlists.items"
        :padding-x="20"
        :padding-top="8"
        :padding-bottom="20"
        :has-more="states.playlists.hasMore"
        :loading-more="states.playlists.loadingMore"
        @click="(item) => navigateToPlaylist(item.id, { source: searchSource, name: item.title })"
        @reach-bottom="onReachBottom('playlists')"
      />
    </div>


    <StreamingLoginDialog
      v-model:open="loginDialogOpen"
      :tab="loginDialogTab"
      @update:open="onLoginDialogClose"
    />
  </div>
</template>
