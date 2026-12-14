<script setup lang="ts">
import { useDataStore } from "@/stores/data";
import { useStatusStore } from "@/stores/status";
import { useLibraryStore } from "@/stores/library";
import {
  isOnlineSearchPlatform,
  resolveContextualSearchSource,
  type SearchSource,
  useSearchSources,
} from "@/composables/useSearchSources";
import { libraryClient } from "@/core/libraryClient";
import { getHotSearches, type HotSearchItem } from "@/apis/search/hot";
import { getSearchSuggest, type SuggestData, type SuggestSimpleItem } from "@/apis/search/suggest";
import { songsByIds as getNeteaseSongsByIds } from "@/apis/song/netease";
import { formatCompact } from "@/utils/format";
import { navigateToAlbum, navigateToArtist, navigateToPlaylist } from "@/utils/navigate";
import { parseMusicLink, type LinkType } from "@/utils/link";
import type { LocalQuickSearchResult } from "@shared/types/library";
import type { Platform } from "@shared/types/platform";
import type { Track, TrackSource } from "@shared/types/player";
import * as player from "@/core/player";
import IconLucideMusic from "~icons/lucide/music";
import IconLucideUser from "~icons/lucide/user";
import IconLucideDisc from "~icons/lucide/disc";
import IconLucideDisc3 from "~icons/lucide/disc-3";
import IconLucideFolder from "~icons/lucide/folder";
import IconLucideListMusic from "~icons/lucide/list-music";
import IconLucideFeather from "~icons/lucide/feather";
import IconLucideLayers from "~icons/lucide/layers";
import IconLucidePackage from "~icons/lucide/package";
import IconLucidePlay from "~icons/lucide/play";
import IconLucideUsers from "~icons/lucide/users";

const { t, locale } = useI18n();
const route = useRoute();
const router = useRouter();
const data = useDataStore();
const status = useStatusStore();
const libraryStore = useLibraryStore();
const {
  sourceTabs,
  availableSourceKeys,
  hasMultipleSources,
  resolveAvailableSource,
  coreCapabilities,
} = useSearchSources();

const dialogOpen = computed({
  get: () => status.searchOpen,
  set: (value: boolean) => (status.searchOpen = value),
});
const activeSource = ref<SearchSource>("local");
const searchQuery = ref("");

const isLocalSource = computed(() => activeSource.value === "local");
const isStreamingSource = computed(() => activeSource.value === "streaming");
const isOnlineSource = computed(() => isOnlineSearchPlatform(activeSource.value));

const trimmedQuery = computed(() => searchQuery.value.trim());

const parsedLink = computed(() =>
  isOnlineSource.value ? parseMusicLink(trimmedQuery.value) : null,
);

const activePlatform = computed<Platform>(() =>
  isOnlineSearchPlatform(activeSource.value)
    ? activeSource.value
    : coreCapabilities.supportsPlatform(status.searchPlatform)
      ? status.searchPlatform
      : "netease",
);

const hotItems = ref<HotSearchItem[]>([]);

const loadHot = async (): Promise<void> => {
  if (!isOnlineSource.value) return;
  try {
    hotItems.value = await getHotSearches(activePlatform.value);
  } catch (err) {
    console.warn("[NavSearch] hot search failed:", err);
    hotItems.value = [];
  }
};

const EMPTY_LOCAL_RESULT: LocalQuickSearchResult = {
  composers: [],
  works: [],
  albums: [],
  tracks: [],
};
const localResult = shallowRef<LocalQuickSearchResult>({ ...EMPTY_LOCAL_RESULT });
const localLoading = ref(false);
const localLoadedQuery = ref("");
let localSearchSeq = 0;

const loadLocalSuggest = useDebounceFn(async (keyword: string) => {
  const seq = ++localSearchSeq;
  localLoading.value = true;
  try {
    const res = await libraryStore.quickSearch(keyword, 6);
    if (seq !== localSearchSeq) return;
    localResult.value = res.success && res.data ? res.data : { ...EMPTY_LOCAL_RESULT };
    localLoadedQuery.value = keyword;
  } catch (err) {
    if (seq !== localSearchSeq) return;
    console.warn("[NavSearch] local quick search failed:", err);
    localResult.value = { ...EMPTY_LOCAL_RESULT };
    localLoadedQuery.value = keyword;
  } finally {
    if (seq === localSearchSeq) localLoading.value = false;
  }
}, 200);

const hasLocalHits = computed(() => {
  const r = localResult.value;
  return (
    r.composers.length > 0 || r.works.length > 0 || r.albums.length > 0 || r.tracks.length > 0
  );
});

const localQuickNav = computed(() => [
  { key: "/composers", label: t("classical.nav.composers"), icon: IconLucideFeather },
  { key: "/works", label: t("classical.nav.works"), icon: IconLucideLayers },
  { key: "/performers", label: t("classical.nav.performers"), icon: IconLucideUsers },
  { key: "/box-sets", label: t("classical.nav.boxSets"), icon: IconLucidePackage },
  { key: "/albums/local", label: t("album.label"), icon: IconLucideDisc3 },
  { key: "/folders", label: t("folder.label"), icon: IconLucideFolder },
]);

const openLocalRoute = (path: string): void => {
  dialogOpen.value = false;
  void router.push(path);
};

const pickLocalComposer = async (name: string): Promise<void> => {
  data.addSearchHistory(name);
  dialogOpen.value = false;
  const res = await libraryStore.getComposers({ q: name });
  const exact = res.success
    ? res.data?.find((item) => item.name.toLowerCase() === name.toLowerCase()) ?? res.data?.[0]
    : undefined;
  if (exact) {
    void router.push({ name: "composer-detail", params: { id: exact.id } });
    return;
  }
  status.searchSource = "local";
  void router.push({ name: "search", query: { q: name, source: "local" } });
};

const openLocalWork = (work: LocalQuickSearchResult["works"][number]): void => {
  if (trimmedQuery.value) data.addSearchHistory(trimmedQuery.value);
  dialogOpen.value = false;
  if (work.id) {
    void router.push({ name: "work-detail", params: { id: work.id } });
    return;
  }
  navigateToAlbum(work.albumName, { source: "local", albumId: work.albumId });
};

const playLocalWork = async (work: LocalQuickSearchResult["works"][number]): Promise<void> => {
  if (trimmedQuery.value) data.addSearchHistory(trimmedQuery.value);
  dialogOpen.value = false;
  const res = await libraryClient.getTracksByIds(work.trackIds);
  if (!res.success || !res.data?.length) return;
  const byId = new Map(res.data.map((track) => [track.id, track]));
  const ordered = work.trackIds
    .map((trackId) => byId.get(trackId))
    .filter((track): track is Track => track !== undefined);
  if (!ordered.length) return;
  await player.playWork(ordered, {
    workId: work.id,
    workTitle: work.title,
    startIndex: 0,
    action: "replace",
    autoPlay: true,
    context: {
      provider: "local",
      originId: work.id,
      originType: "work",
      originName: work.composer ? `${work.composer} · ${work.title}` : work.title,
    },
  });
};

const pickLocalAlbum = (album: LocalQuickSearchResult["albums"][number]): void => {
  if (trimmedQuery.value) data.addSearchHistory(trimmedQuery.value);
  dialogOpen.value = false;
  navigateToAlbum(album.name, { source: "local", albumId: album.id });
};

const pickLocalTrack = async (track: Track): Promise<void> => {
  if (trimmedQuery.value) data.addSearchHistory(trimmedQuery.value);
  dialogOpen.value = false;
  try {
    await player.playNow(track);
  } catch (err) {
    console.warn("[NavSearch] play local track failed:", err);
  }
};

const onScopeChange = (value: string): void => {
  const next = resolveAvailableSource(value);
  activeSource.value = next;
  status.searchSource = next;
  if (isOnlineSearchPlatform(next)) {
    status.searchPlatform = next;
  }
};

const EMPTY_SUGGEST: SuggestData = {
  songs: [],
  albums: [],
  artists: [],
  playlists: [],
  platform: "netease",
};
const suggest = ref<SuggestData>({ ...EMPTY_SUGGEST });

const loadSuggest = useDebounceFn(async (keyword: string) => {
  try {
    suggest.value = await getSearchSuggest(keyword, activePlatform.value);
  } catch (err) {
    console.warn("[NavSearch] suggest failed:", err);
  }
}, 300);

type SuggestKind = "song" | "artist" | "album" | "playlist";

interface SuggestEntry extends SuggestSimpleItem {
  track?: Track;
}

const suggestSections = computed(
  (): Array<{
    kind: SuggestKind;
    icon: unknown;
    label: string;
    items: SuggestEntry[];
  }> => {
    const current = suggest.value;
    const fallbackSource = current.platform;
    return [
      {
        kind: "song" as SuggestKind,
        icon: IconLucideMusic,
        label: t("search.tabs.songs"),
        items: current.songs.map<SuggestEntry>((song) => ({
          id: song.id,
          name: song.name,
          subtitle: [song.artist, song.album].filter(Boolean).join(" · ") || undefined,
          source: song.source ?? fallbackSource,
          track: song.track,
        })),
      },
      {
        kind: "artist" as SuggestKind,
        icon: IconLucideUser,
        label: t("search.tabs.artists"),
        items: current.artists,
      },
      {
        kind: "album" as SuggestKind,
        icon: IconLucideDisc,
        label: t("search.tabs.albums"),
        items: current.albums,
      },
      {
        kind: "playlist" as SuggestKind,
        icon: IconLucideListMusic,
        label: t("search.tabs.playlists"),
        items: current.playlists,
      },
    ].filter((sec) => sec.items.length > 0);
  },
);

const submit = (raw: string): void => {
  const word = raw.trim();
  if (!word) return;
  data.addSearchHistory(word);
  status.searchSource = activeSource.value;
  if (isOnlineSearchPlatform(activeSource.value)) {
    status.searchPlatform = activeSource.value;
  }
  router.push({ name: "search", query: { q: word, source: activeSource.value } });
  dialogOpen.value = false;
};

const onSubmit = (): void => submit(trimmedQuery.value);
const onPickKeyword = (keyword: string): void => submit(keyword);
const onRemoveHistory = (keyword: string): void => data.removeSearchHistory(keyword);
const onClearHistory = (): void => data.clearSearchHistory();

const navigateToResource = async (
  kind: SuggestKind | LinkType,
  id: string,
  source: TrackSource,
  name?: string,
): Promise<void> => {
  dialogOpen.value = false;
  switch (kind) {
    case "song":
      await playNeteaseSong(id);
      break;
    case "artist":
      navigateToArtist(name, { source, artistId: id });
      break;
    case "album":
      navigateToAlbum(name, { source, albumId: id });
      break;
    case "playlist":
      navigateToPlaylist(id, { source, name });
      break;
  }
};

const playNeteaseSong = async (id: string): Promise<void> => {
  try {
    const [track] = await getNeteaseSongsByIds([Number(id)]);
    if (track) await player.playNow(track);
  } catch (err) {
    console.warn("[NavSearch] play song failed:", err);
  }
};

const playSuggestSong = async (entry: SuggestEntry): Promise<void> => {
  if (entry.track) {
    try {
      await player.playNow(entry.track);
    } catch (err) {
      console.warn("[NavSearch] play suggested song failed:", err);
    }
    return;
  }
  await playNeteaseSong(entry.id);
};

const onPickSuggest = (kind: SuggestKind, entry: SuggestEntry): void => {
  if (trimmedQuery.value) data.addSearchHistory(trimmedQuery.value);
  if (kind === "song") {
    dialogOpen.value = false;
    void playSuggestSong(entry);
    return;
  }
  navigateToResource(kind, entry.id, entry.source ?? suggest.value.platform, entry.name);
};

const onPickLink = (): void => {
  const link = parsedLink.value;
  if (!link) return;
  navigateToResource(link.type, link.id, link.source);
};

const bodyRef = ref<HTMLElement | null>(null);
const bodyHeight = ref<number | null>(null);

useResizeObserver(bodyRef, (entries) => {
  if (bodyHeight.value === null) return;
  const next = entries[0]?.borderBoxSize?.[0]?.blockSize;
  if (next != null) bodyHeight.value = next;
});

const bodyStyle = computed(() =>
  bodyHeight.value !== null ? { height: `${bodyHeight.value}px` } : undefined,
);

const activeIndex = ref(-1);

const keyboardItems = computed(() => {
  const items: Array<{ id: string; action: () => void }> = [];
  if (isLocalSource.value) {
    if (trimmedQuery.value) {
      items.push({ id: "quick", action: onSubmit });
      for (const composer of localResult.value.composers) {
        items.push({
          id: `local-composer-${composer.name}`,
          action: () => pickLocalComposer(composer.name),
        });
      }
      for (const work of localResult.value.works) {
        items.push({
          id: `local-work-${work.id}`,
          action: () => openLocalWork(work),
        });
      }
      for (const album of localResult.value.albums) {
        items.push({
          id: `local-album-${album.id}`,
          action: () => pickLocalAlbum(album),
        });
      }
      for (const track of localResult.value.tracks) {
        items.push({
          id: `local-track-${track.id}`,
          action: () => void pickLocalTrack(track),
        });
      }
    } else {
      for (const word of data.searchHistory) {
        items.push({ id: `history-${word}`, action: () => onPickKeyword(word) });
      }
      for (const nav of localQuickNav.value) {
        items.push({ id: `local-nav-${nav.key}`, action: () => openLocalRoute(nav.key) });
      }
    }
    return items;
  }

  if (isStreamingSource.value) {
    if (trimmedQuery.value) {
      items.push({ id: "quick", action: onSubmit });
    } else {
      for (const word of data.searchHistory) {
        items.push({ id: `history-${word}`, action: () => onPickKeyword(word) });
      }
    }
    return items;
  }

  if (trimmedQuery.value) {
    if (parsedLink.value) {
      items.push({ id: "parsed-link", action: onPickLink });
    }
    items.push({ id: "quick", action: onSubmit });
    for (const sec of suggestSections.value) {
      for (const entry of sec.items) {
        items.push({
          id: `${sec.kind}-${entry.id}`,
          action: () => onPickSuggest(sec.kind, entry),
        });
      }
    }
  } else {
    for (const word of data.searchHistory) {
      items.push({ id: `history-${word}`, action: () => onPickKeyword(word) });
    }
    hotItems.value
      .slice(0, 20)
      .forEach((item, idx) =>
        items.push({ id: `hot-${item.keyword}-${idx}`, action: () => onPickKeyword(item.keyword) }),
      );
  }
  return items;
});

watch(keyboardItems, () => {
  activeIndex.value = -1;
});

const isActive = (id: string) => {
  return activeIndex.value >= 0 && keyboardItems.value[activeIndex.value]?.id === id;
};

const scrollToActive = async () => {
  await nextTick();
  const id = keyboardItems.value[activeIndex.value]?.id;
  if (!id || !bodyRef.value) return;
  const safeId = id.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  const el = bodyRef.value.querySelector(`[data-search-id="${safeId}"]`) as HTMLElement;
  if (el) {
    el.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }
};

const onKeydown = (e: KeyboardEvent) => {
  if (e.key === "ArrowDown") {
    e.preventDefault();
    if (keyboardItems.value.length === 0) return;
    activeIndex.value = (activeIndex.value + 1) % keyboardItems.value.length;
    scrollToActive();
  } else if (e.key === "ArrowUp") {
    e.preventDefault();
    if (keyboardItems.value.length === 0) return;
    activeIndex.value =
      (activeIndex.value - 1 + keyboardItems.value.length) % keyboardItems.value.length;
    scrollToActive();
  } else if (e.key === "Enter") {
    if (e.isComposing) return;
    e.preventDefault();
    if (activeIndex.value >= 0 && activeIndex.value < keyboardItems.value.length) {
      keyboardItems.value[activeIndex.value].action();
    } else {
      onSubmit();
    }
  }
};

const onMouseMove = () => {
  if (activeIndex.value !== -1) {
    activeIndex.value = -1;
  }
};

watch([activeSource, availableSourceKeys], ([source, keys]) => {
  if (!keys.includes(source)) {
    activeSource.value = "local";
  }
});

watch(trimmedQuery, (kw, prev) => {
  suggest.value = { ...EMPTY_SUGGEST };
  localResult.value = { ...EMPTY_LOCAL_RESULT };
  localLoadedQuery.value = "";
  localSearchSeq++;
  if (kw) {
    if (!prev) bodyHeight.value = 0;
    if (isLocalSource.value) loadLocalSuggest(kw);
    else if (isOnlineSource.value) loadSuggest(kw);
  } else {
    localLoading.value = false;
  }
});

watch(activeSource, (source) => {
  activeIndex.value = -1;
  if (!dialogOpen.value) return;
  localResult.value = { ...EMPTY_LOCAL_RESULT };
  localLoadedQuery.value = "";
  suggest.value = { ...EMPTY_SUGGEST };
  if (source === "local") {
    hotItems.value = [];
    if (trimmedQuery.value) loadLocalSuggest(trimmedQuery.value);
  } else if (source === "streaming") {
    hotItems.value = [];
  } else {
    hotItems.value = [];
    if (trimmedQuery.value) {
      loadSuggest(trimmedQuery.value);
    } else {
      void loadHot();
    }
  }
});

watch(dialogOpen, (open) => {
  if (open) {
    searchQuery.value = "";
    localResult.value = { ...EMPTY_LOCAL_RESULT };
    localLoadedQuery.value = "";
    suggest.value = { ...EMPTY_SUGGEST };
    activeSource.value = resolveContextualSearchSource({
      routeName: route.name,
      routePath: route.path,
      routeQuerySource: route.query.source,
      persistedSource: status.searchSource,
      availableSources: availableSourceKeys.value,
    });
    if (isOnlineSearchPlatform(activeSource.value)) {
      status.searchPlatform = activeSource.value;
      hotItems.value = [];
      void loadHot();
    }
  } else {
    bodyHeight.value = null;
    activeIndex.value = -1;
    localSearchSeq++;
    localLoading.value = false;
  }
});
</script>

<template>

  <div class="flex items-center gap-2 shrink-0">
    <div
      role="button"
      :aria-label="t('nav.searchPlaceholder')"
      class="w-10 sm:w-60 h-10 px-2.5 sm:px-4 cursor-pointer flex items-center justify-center sm:justify-start gap-2 rounded-full border border-solid bg-on-surface/3 border-on-surface/15 hover:bg-on-surface/10 hover:border-on-surface/25 transition-colors duration-250 select-none"
      @click="dialogOpen = true"
      @contextmenu.prevent="dialogOpen = true"
      @mousedown.prevent
    >
      <IconLucideSearch class="size-4 text-on-surface-variant/50 shrink-0" />
      <span class="hidden sm:inline flex-1 min-w-0 truncate text-base text-on-surface-variant/40">
        {{ t("nav.searchPlaceholder") }}
      </span>
    </div>
  </div>

  <SDialog
    v-model:open="dialogOpen"
    :closable="false"
    :content-style="{ padding: 0 }"
    width="min(560px, calc(100vw - 24px))"
    top="10vh"
  >
    <div class="flex flex-col">
      <div class="flex flex-col gap-2.5 px-4 pt-4 pb-3">
        <div v-if="hasMultipleSources" class="max-w-full overflow-x-auto">
          <div class="inline-block min-w-52">
            <STabs
              :model-value="activeSource"
              :tabs="sourceTabs"
              type="segment"
              size="small"
              round
              @update:model-value="onScopeChange"
            />
          </div>
        </div>
        <NavSearchInput
          v-model="searchQuery"
          :placeholder="
            isLocalSource ? t('classical.search.localPlaceholder') : t('nav.searchPlaceholder')
          "
          @keydown="onKeydown"
        />
      </div>
      <div class="overflow-hidden transition-[height] duration-300 ease-out" :style="bodyStyle">
        <div
          ref="bodyRef"
          class="max-h-[65vh] overflow-y-auto px-4 pb-4 flex flex-col gap-4"
          @mousemove="onMouseMove"
        >
          <template v-if="isLocalSource">
            <template v-if="trimmedQuery">
              <div class="flex flex-col gap-1.5">
                <div class="px-2 flex items-center gap-1.5 text-sm font-medium text-primary">
                  <IconLucideZap class="size-4" />
                  <span>{{ t("nav.searchSection.quick") }}</span>
                </div>
                <div
                  class="min-w-0 flex items-center gap-2.5 px-2 py-1.5 rounded-lg cursor-pointer hover:bg-on-surface/5 transition-colors duration-200"
                  :class="{ 'bg-on-surface/5': isActive('quick') }"
                  data-search-id="quick"
                  @click="onSubmit"
                >
                  <span class="flex-1 truncate text-sm text-on-surface">
                    {{ t("nav.searchGoto", { keyword: trimmedQuery }) }}
                  </span>
                  <IconLucideArrowRight class="size-4 shrink-0 text-on-surface-variant" />
                </div>
              </div>

              <div v-if="localResult.composers.length > 0" class="flex flex-col gap-1.5">
                <div class="px-2 flex items-center gap-1.5 text-sm font-medium text-primary">
                  <IconLucideFeather class="size-4" />
                  <span>{{ t("classical.search.composers") }}</span>
                </div>
                <div
                  v-for="composer in localResult.composers"
                  :key="composer.name"
                  class="min-w-0 flex items-center gap-2.5 px-2 py-1.5 rounded-lg cursor-pointer hover:bg-on-surface/5 transition-colors duration-200"
                  :class="{ 'bg-on-surface/5': isActive(`local-composer-${composer.name}`) }"
                  :data-search-id="`local-composer-${composer.name}`"
                  @click="pickLocalComposer(composer.name)"
                >
                  <div class="flex-1 min-w-0 flex flex-col leading-tight">
                    <span class="truncate text-sm text-on-surface">{{ composer.name }}</span>
                    <span class="truncate text-xs text-on-surface-variant">
                      {{
                        t("classical.search.composerMeta", {
                          albums: composer.albumCount,
                          tracks: composer.trackCount,
                        })
                      }}
                    </span>
                  </div>
                </div>
              </div>

              <div v-if="localResult.works.length > 0" class="flex flex-col gap-1.5">
                <div class="px-2 flex items-center gap-1.5 text-sm font-medium text-primary">
                  <IconLucideLayers class="size-4" />
                  <span>{{ t("classical.search.works") }}</span>
                </div>
                <div
                  v-for="work in localResult.works"
                  :key="work.id"
                  class="group min-w-0 flex items-center gap-2.5 px-2 py-1.5 rounded-lg cursor-pointer hover:bg-on-surface/5 transition-colors duration-200"
                  :class="{ 'bg-on-surface/5': isActive(`local-work-${work.id}`) }"
                  :data-search-id="`local-work-${work.id}`"
                  @click="openLocalWork(work)"
                >
                  <div class="flex-1 min-w-0 flex flex-col leading-tight">
                    <span class="line-clamp-2 break-words text-sm text-on-surface">
                      <template v-if="work.composer">{{ work.composer }} · </template>
                      {{ work.title }}
                    </span>
                    <span class="truncate text-xs text-on-surface-variant">
                      <template v-if="work.catalogNumber">{{ work.catalogNumber }} · </template>
                      {{ work.albumName }} ·
                      {{ t("classical.movementsCount", { count: work.trackCount }) }}
                    </span>
                  </div>
                  <SButton
                    variant="ghost"
                    circle
                    size="small"
                    class="shrink-0"
                    :title="t('classical.playWork')"
                    @click.stop="playLocalWork(work)"
                  >
                    <template #icon><IconLucidePlay class="size-3.5" /></template>
                  </SButton>
                </div>
              </div>

              <div v-if="localResult.albums.length > 0" class="flex flex-col gap-1.5">
                <div class="px-2 flex items-center gap-1.5 text-sm font-medium text-primary">
                  <IconLucideDisc class="size-4" />
                  <span>{{ t("classical.search.albums") }}</span>
                </div>
                <div
                  v-for="album in localResult.albums"
                  :key="album.id"
                  class="min-w-0 flex items-center gap-2.5 px-2 py-1.5 rounded-lg cursor-pointer hover:bg-on-surface/5 transition-colors duration-200"
                  :class="{ 'bg-on-surface/5': isActive(`local-album-${album.id}`) }"
                  :data-search-id="`local-album-${album.id}`"
                  @click="pickLocalAlbum(album)"
                >
                  <SImg
                    v-if="album.cover"
                    :src="album.cover"
                    :alt="album.name"
                    class="size-9 shrink-0 rounded-md"
                  />
                  <div class="flex-1 min-w-0 flex flex-col leading-tight">
                    <span class="truncate text-sm text-on-surface">{{ album.name }}</span>
                    <span class="truncate text-xs text-on-surface-variant">
                      {{
                        [album.artist, album.yearRange ?? (album.year ? String(album.year) : "")]
                          .filter(Boolean)
                          .join(" · ")
                      }}
                    </span>
                  </div>
                </div>
              </div>

              <div v-if="localResult.tracks.length > 0" class="flex flex-col gap-1.5">
                <div class="px-2 flex items-center gap-1.5 text-sm font-medium text-primary">
                  <IconLucideMusic class="size-4" />
                  <span>{{ t("classical.search.tracks") }}</span>
                </div>
                <div
                  v-for="track in localResult.tracks"
                  :key="track.id"
                  class="min-w-0 flex items-center gap-2.5 px-2 py-1.5 rounded-lg cursor-pointer hover:bg-on-surface/5 transition-colors duration-200"
                  :class="{ 'bg-on-surface/5': isActive(`local-track-${track.id}`) }"
                  :data-search-id="`local-track-${track.id}`"
                  @click="pickLocalTrack(track)"
                >
                  <div class="flex-1 min-w-0 flex flex-col leading-tight">
                    <span class="line-clamp-2 break-words text-sm text-on-surface">
                      {{ track.title }}
                    </span>
                    <span class="truncate text-xs text-on-surface-variant">
                      {{
                        [
                          track.composer,
                          track.artists.map((artist) => artist.name).join(" / "),
                          track.album?.name,
                        ]
                          .filter(Boolean)
                          .join(" · ")
                      }}
                    </span>
                  </div>
                </div>
              </div>

              <div
                v-if="localLoading && !hasLocalHits"
                class="py-6 flex items-center justify-center gap-2 text-xs text-on-surface-variant/60"
              >
                <SLoading class="size-4" />
                <span>{{ t("common.loading") }}</span>
              </div>
              <div
                v-else-if="localLoadedQuery === trimmedQuery && !hasLocalHits"
                class="py-6 text-center text-xs text-on-surface-variant/55"
              >
                {{ t("classical.search.localNoMatches") }}
              </div>
            </template>

            <template v-else>
              <div v-if="data.searchHistory.length > 0" class="flex flex-col gap-2">
                <div class="px-2 flex items-center justify-between">
                  <div class="flex items-center gap-1.5 text-sm font-medium text-primary">
                    <IconLucideHistory class="size-4" />
                    <span>{{ t("nav.searchSection.history") }}</span>
                  </div>
                  <SButton variant="ghost" size="tiny" circle @click="onClearHistory">
                    <template #icon><IconLucideTrash2 /></template>
                  </SButton>
                </div>
                <div class="flex flex-wrap gap-1.5">
                  <STag
                    v-for="word in data.searchHistory"
                    :key="word"
                    type="default"
                    round
                    closable
                    class="max-w-50 cursor-pointer hover:bg-on-surface/20 transition-colors duration-200"
                    :class="{ 'bg-on-surface/20': isActive(`history-${word}`) }"
                    :data-search-id="`history-${word}`"
                    @click="onPickKeyword(word)"
                    @close="onRemoveHistory(word)"
                  >
                    <span class="truncate">{{ word }}</span>
                  </STag>
                </div>
              </div>

              <div class="flex flex-col gap-2">
                <div class="px-2 flex items-center gap-1.5 text-sm font-medium text-primary">
                  <IconLucideDisc3 class="size-4" />
                  <span>{{ t("classical.search.quickNav") }}</span>
                </div>
                <div class="grid grid-cols-2 gap-1.5">
                  <button
                    v-for="nav in localQuickNav"
                    :key="nav.key"
                    type="button"
                    class="flex items-center gap-2 rounded-lg border border-solid border-on-surface/10 px-3 py-2 text-left text-sm text-on-surface transition-colors hover:bg-on-surface/6"
                    :class="{ 'bg-on-surface/6': isActive(`local-nav-${nav.key}`) }"
                    :data-search-id="`local-nav-${nav.key}`"
                    @click="openLocalRoute(nav.key)"
                  >
                    <component :is="nav.icon" class="size-4 shrink-0 text-primary" />
                    <span class="truncate">{{ nav.label }}</span>
                  </button>
                </div>
              </div>

              <div
                v-if="data.searchHistory.length === 0"
                class="py-4 text-center text-xs text-on-surface-variant/45"
              >
                {{ t("classical.search.localEmpty") }}
              </div>
            </template>
          </template>

          <template v-else-if="isStreamingSource">
            <div v-if="trimmedQuery" class="flex flex-col gap-1.5">
              <div class="px-2 flex items-center gap-1.5 text-sm font-medium text-primary">
                <IconLucideZap class="size-4" />
                <span>{{ t("nav.searchSection.quick") }}</span>
              </div>
              <div
                class="min-w-0 flex items-center gap-2.5 px-2 py-1.5 rounded-lg cursor-pointer hover:bg-on-surface/5 transition-colors duration-200"
                :class="{ 'bg-on-surface/5': isActive('quick') }"
                data-search-id="quick"
                @click="onSubmit"
              >
                <span class="flex-1 truncate text-sm text-on-surface">
                  {{ t("nav.searchGoto", { keyword: trimmedQuery }) }}
                </span>
                <IconLucideArrowRight class="size-4 shrink-0 text-on-surface-variant" />
              </div>
            </div>
            <template v-else>
              <div v-if="data.searchHistory.length > 0" class="flex flex-col gap-2">
                <div class="px-2 flex items-center justify-between">
                  <div class="flex items-center gap-1.5 text-sm font-medium text-primary">
                    <IconLucideHistory class="size-4" />
                    <span>{{ t("nav.searchSection.history") }}</span>
                  </div>
                  <SButton variant="ghost" size="tiny" circle @click="onClearHistory">
                    <template #icon><IconLucideTrash2 /></template>
                  </SButton>
                </div>
                <div class="flex flex-wrap gap-1.5">
                  <STag
                    v-for="word in data.searchHistory"
                    :key="word"
                    type="default"
                    round
                    closable
                    class="max-w-50 cursor-pointer hover:bg-on-surface/20 transition-colors duration-200"
                    :class="{ 'bg-on-surface/20': isActive(`history-${word}`) }"
                    :data-search-id="`history-${word}`"
                    @click="onPickKeyword(word)"
                    @close="onRemoveHistory(word)"
                  >
                    <span class="truncate">{{ word }}</span>
                  </STag>
                </div>
              </div>
              <div
                v-else
                class="py-10 flex flex-col items-center justify-center gap-2 text-on-surface-variant/40"
              >
                <IconLucideSearch class="size-8" />
                <span class="text-xs">{{ t("nav.searchEmpty") }}</span>
              </div>
            </template>
          </template>

          <template v-else-if="trimmedQuery">

            <div class="flex flex-col gap-1.5">
              <div class="px-2 flex items-center gap-1.5 text-sm font-medium text-primary">
                <IconLucideZap class="size-4" />
                <span>{{ t("nav.searchSection.quick") }}</span>
              </div>

              <div
                v-if="parsedLink"
                class="min-w-0 flex items-center gap-2.5 px-2 py-1.5 rounded-lg cursor-pointer hover:bg-on-surface/5 transition-colors duration-200"
                :class="{ 'bg-on-surface/5': isActive('parsed-link') }"
                data-search-id="parsed-link"
                @click="onPickLink"
              >
                <span class="flex-1 truncate text-sm text-on-surface">
                  {{ t(`nav.link.${parsedLink.type}`, { id: parsedLink.id }) }}
                </span>
                <IconLucideArrowRight class="size-4 shrink-0 text-on-surface-variant" />
              </div>

              <div
                class="min-w-0 flex items-center gap-2.5 px-2 py-1.5 rounded-lg cursor-pointer hover:bg-on-surface/5 transition-colors duration-200"
                :class="{ 'bg-on-surface/5': isActive('quick') }"
                data-search-id="quick"
                @click="onSubmit"
              >
                <span class="flex-1 truncate text-sm text-on-surface">
                  {{ t("nav.searchGoto", { keyword: trimmedQuery }) }}
                </span>
                <IconLucideArrowRight class="size-4 shrink-0 text-on-surface-variant" />
              </div>
            </div>

            <div v-for="sec in suggestSections" :key="sec.kind" class="flex flex-col gap-1.5">
              <div class="px-2 flex items-center gap-1.5 text-sm font-medium text-primary">
                <component :is="sec.icon" class="size-4" />
                <span>{{ sec.label }}</span>
              </div>
              <div
                v-for="entry in sec.items"
                :key="entry.id"
                class="min-w-0 flex items-center gap-2.5 px-2 py-1.5 rounded-lg cursor-pointer hover:bg-on-surface/5 transition-colors duration-200"
                :class="{ 'bg-on-surface/5': isActive(`${sec.kind}-${entry.id}`) }"
                :data-search-id="`${sec.kind}-${entry.id}`"
                @click="onPickSuggest(sec.kind, entry)"
              >
                <div class="flex-1 min-w-0 flex flex-col leading-tight">
                  <span class="truncate text-sm text-on-surface">{{ entry.name }}</span>
                  <span v-if="entry.subtitle" class="truncate text-xs text-on-surface-variant">
                    {{ entry.subtitle }}
                  </span>
                </div>
              </div>
            </div>
          </template>
          <template v-else>

            <div v-if="data.searchHistory.length > 0" class="flex flex-col gap-2">
              <div class="px-2 flex items-center justify-between">
                <div class="flex items-center gap-1.5 text-sm font-medium text-primary">
                  <IconLucideHistory class="size-4" />
                  <span>{{ t("nav.searchSection.history") }}</span>
                </div>
                <SButton variant="ghost" size="tiny" circle @click="onClearHistory">
                  <template #icon><IconLucideTrash2 /></template>
                </SButton>
              </div>
              <div class="flex flex-wrap gap-1.5">
                <STag
                  v-for="word in data.searchHistory"
                  :key="word"
                  type="default"
                  round
                  closable
                  class="max-w-50 cursor-pointer hover:bg-on-surface/20 transition-colors duration-200"
                  :class="{ 'bg-on-surface/20': isActive(`history-${word}`) }"
                  :data-search-id="`history-${word}`"
                  @click="onPickKeyword(word)"
                  @close="onRemoveHistory(word)"
                >
                  <span class="truncate">{{ word }}</span>
                </STag>
              </div>
            </div>

            <div
              v-if="data.searchHistory.length === 0 && hotItems.length === 0"
              class="py-10 flex flex-col items-center justify-center gap-2 text-on-surface-variant/40"
            >
              <IconLucideSearch class="size-8" />
              <span class="text-xs">{{ t("nav.searchEmpty") }}</span>
            </div>

            <div v-if="hotItems.length > 0" class="flex flex-col gap-2">
              <div class="px-2 flex items-center gap-1.5 text-sm font-medium text-primary">
                <IconLucideFlame class="size-4" />
                <span>{{ t("nav.searchSection.hot") }}</span>
              </div>
              <div class="grid grid-cols-1 sm:grid-cols-2 gap-x-2 gap-y-0.5">
                <div
                  v-for="(item, idx) in hotItems.slice(0, 20)"
                  :key="`${item.keyword}-${idx}`"
                  class="min-h-11 min-w-0 flex items-center gap-2.5 px-2 py-1.5 rounded-lg cursor-pointer hover:bg-on-surface/5 transition-colors duration-200"
                  :class="{ 'bg-on-surface/5': isActive(`hot-${item.keyword}-${idx}`) }"
                  :data-search-id="`hot-${item.keyword}-${idx}`"
                  @click="onPickKeyword(item.keyword)"
                >
                  <span
                    class="shrink-0 w-5 text-center text-sm font-semibold tabular-nums text-on-surface-variant/50"
                  >
                    {{ idx + 1 }}
                  </span>
                  <div class="flex-1 min-w-0 flex flex-col leading-tight">
                    <span class="truncate text-sm text-on-surface">{{ item.keyword }}</span>
                    <span v-if="item.content" class="truncate text-xs text-on-surface-variant">
                      {{ item.content }}
                    </span>
                  </div>
                  <span
                    v-if="item.score"
                    class="shrink-0 text-xs tabular-nums text-on-surface-variant/50"
                  >
                    {{ formatCompact(item.score, locale) }}
                  </span>
                </div>
              </div>
            </div>
          </template>
        </div>
      </div>
    </div>
  </SDialog>
</template>
