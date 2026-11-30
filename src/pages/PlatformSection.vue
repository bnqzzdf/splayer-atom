<script setup lang="ts">
defineOptions({ name: "PlatformSection" });

import type { CoverItem } from "@/types/artist";
import CoverList from "@/components/list/CoverList.vue";
import * as qobuzApi from "@/apis/qobuz";
import * as tidalApi from "@/apis/tidal";
import { fetchQQMusicNewAlbums, fetchQQMusicNewSongs } from "@/apis/playlist/qqmusic";
import { fetchKugouHotArtists, fetchKugouNewSongs } from "@/apis/playlist/kugou";
import { fetchNeteaseHotArtists, fetchNeteaseNewAlbums } from "@/apis/playlist/netease";
import {
  asArray,
  asRecord,
  coverToNeteaseItem,
  homeItemToCoverItem,
  kgHotArtistToItem,
  openPlatformHomeItem,
  qmNewAlbumToItem,
  qobuzSectionEndpoint,
  shelfDefaultTab,
  toQobuzItem,
  toTidalItem,
  trackToAlbumItem,
  type HomeItem,
  type Platform,
} from "@/services/platformHome";
import IconLucideArrowLeft from "~icons/lucide/arrow-left";

const { t, locale } = useI18n();
const router = useRouter();
const route = useRoute();

const PAGE_SIZE = 30;
const SHELF_PAGE_SIZE = 60;

const platform = computed(() => String(route.params.platform ?? "") as Platform);
const sectionKey = computed(() => String(route.params.section ?? ""));
const title = computed(() => String(route.query.title ?? ""));
const genre = computed(() => (route.query.genre ? String(route.query.genre) : undefined));
const tidalPath = computed(() => (route.query.path ? String(route.query.path) : undefined));
const tidalModuleType = computed(() => (route.query.type ? String(route.query.type) : ""));
const shelfTab = computed(() => (route.query.tab ? String(route.query.tab) : undefined));

const homeItems = ref<HomeItem[]>([]);
const loading = ref(false);
const loadingMore = ref(false);
const hasMore = ref(false);
const error = ref("");
let offset = 0;
let loadSeq = 0;

const items = computed<CoverItem[]>(() => homeItems.value.map(homeItemToCoverItem));

const fetchPage = async (): Promise<{ list: HomeItem[]; more: boolean }> => {
  if (platform.value === "qqmusic" || platform.value === "kugou") {
    const shelf = sectionKey.value;
    const tab = Number(shelfTab.value ?? shelfDefaultTab(shelf) ?? 1) || 1;
    if (shelf === "qm-new-songs") {
      const tracks = await fetchQQMusicNewSongs(SHELF_PAGE_SIZE, tab);
      return { list: tracks.map(trackToAlbumItem), more: false };
    }
    if (shelf === "qm-new-albums") {
      const albums = await fetchQQMusicNewAlbums(SHELF_PAGE_SIZE, tab);
      return { list: albums.map(qmNewAlbumToItem), more: false };
    }
    if (shelf === "kg-new-songs") {
      const tracks = await fetchKugouNewSongs(SHELF_PAGE_SIZE, tab);
      return { list: tracks.map(trackToAlbumItem), more: false };
    }
    if (shelf === "kg-hot-artists") {
      const artists = await fetchKugouHotArtists(SHELF_PAGE_SIZE, tab);
      return { list: artists.map(kgHotArtistToItem), more: false };
    }
    throw new Error(t("platformSection.unsupported"));
  }

  if (platform.value === "netease") {
    const shelf = sectionKey.value;
    const tab = shelfTab.value ?? shelfDefaultTab(shelf) ?? "";
    if (shelf === "ncm-new-albums") {
      const albums = await fetchNeteaseNewAlbums(PAGE_SIZE, tab, offset);
      return {
        list: albums.map((album) => coverToNeteaseItem(album, "album")),
        more: albums.length >= PAGE_SIZE,
      };
    }
    if (shelf === "ncm-hot-artists") {
      const artists = await fetchNeteaseHotArtists(PAGE_SIZE, Number(tab), offset);
      return {
        list: artists.map((artist) => coverToNeteaseItem(artist, "artist")),
        more: artists.length >= PAGE_SIZE,
      };
    }
    throw new Error(t("platformSection.unsupported"));
  }

  if (platform.value === "qobuz") {
    const endpoint = qobuzSectionEndpoint(sectionKey.value);
    if (!endpoint) throw new Error(t("platformSection.unsupported"));
    const data = await qobuzApi.discoverSection(endpoint, {
      ...(genre.value ? { genre_id: genre.value } : {}),
      limit: PAGE_SIZE,
      offset,
    });
    return {
      list: asArray(data.items)
        .map(toQobuzItem)
        .filter((entry): entry is HomeItem => entry !== null),
      more: data.has_more === true,
    };
  }

  const path = tidalPath.value;
  if (!path) throw new Error(t("platformSection.unsupported"));
  const data = asRecord(
    await tidalApi.pagesGet(path, { limit: PAGE_SIZE, offset, locale: locale.value }),
  );
  const list = asArray(data.items)
    .map((entry) => toTidalItem(entry, tidalModuleType.value))
    .filter((entry): entry is HomeItem => entry !== null);
  const total = typeof data.totalNumberOfItems === "number" ? data.totalNumberOfItems : undefined;
  return {
    list,
    more: total === undefined ? list.length >= PAGE_SIZE : offset + list.length < total,
  };
};

const load = async (): Promise<void> => {
  const seq = ++loadSeq;
  loading.value = true;
  loadingMore.value = false;
  error.value = "";
  offset = 0;
  homeItems.value = [];
  hasMore.value = false;
  try {
    const { list, more } = await fetchPage();
    if (seq !== loadSeq) return;
    homeItems.value = list;
    offset = list.length;
    hasMore.value = more;
    if (!list.length) error.value = t("platformHome.empty");
  } catch (err) {
    if (seq !== loadSeq) return;
    error.value = err instanceof Error ? err.message : t("platformHome.loadFailed");
  } finally {
    if (seq === loadSeq) loading.value = false;
  }
};

const loadMore = async (): Promise<void> => {
  if (loading.value || loadingMore.value || !hasMore.value) return;
  const seq = loadSeq;
  loadingMore.value = true;
  try {
    const { list, more } = await fetchPage();
    if (seq !== loadSeq) return;
    homeItems.value = [...homeItems.value, ...list];
    offset += list.length;
    hasMore.value = more && list.length > 0;
  } catch (err) {
    if (seq !== loadSeq) return;
    hasMore.value = false;
    error.value = err instanceof Error ? err.message : t("platformHome.loadFailed");
  } finally {
    if (seq === loadSeq) loadingMore.value = false;
  }
};

const openItem = (cover: CoverItem): void => {
  const item = homeItems.value.find((entry) => entry.id === cover.id);
  if (item) openPlatformHomeItem(item, platform.value);
};

const goBack = (): void => {
  if (window.history.state?.back) router.back();
  else void router.push({ name: "platforms" });
};

watch([platform, sectionKey, tidalPath, genre, shelfTab], () => void load(), { immediate: true });
</script>

<template>
  <div class="flex h-full flex-col">
    <div class="flex shrink-0 items-center gap-2 px-5 pt-4 pb-2">
      <button
        type="button"
        class="flex shrink-0 items-center gap-1 text-sm text-on-surface-variant transition-colors hover:text-primary"
        @click="goBack"
      >
        <IconLucideArrowLeft class="size-4" />
        {{ t("platformSection.back") }}
      </button>
      <h1 class="truncate text-base font-semibold text-on-surface">{{ title }}</h1>
    </div>

    <div
      v-if="loading && !items.length"
      class="flex flex-1 items-center justify-center text-sm text-on-surface-variant"
    >
      {{ t("common.loading") }}
    </div>
    <div
      v-else-if="error && !items.length"
      class="flex flex-1 items-center justify-center px-6 text-center text-sm text-on-surface-variant"
    >
      {{ error }}
    </div>
    <div v-else class="min-h-0 flex-1">
      <CoverList
        :items="items"
        :padding-x="20"
        :padding-top="4"
        :padding-bottom="20"
        :has-more="hasMore"
        :loading-more="loadingMore"
        @click="openItem"
        @reach-bottom="loadMore"
      />
    </div>
  </div>
</template>
