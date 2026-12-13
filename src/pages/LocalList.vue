<script setup lang="ts">
defineOptions({ name: "LocalList" });

import type { CoverItem } from "@/types/artist";
import type { SSelectOption } from "@/components/ui/SSelect.vue";
import type { AlbumSummary, ArtistSummary, LibraryFilterParams } from "@shared/types/library";
import { useLibraryStore, type LibraryLoadState } from "@/stores/library";
import { useSettingsDialog } from "@/settings/useSettingsDialog";
import CoverList from "@/components/list/CoverList.vue";
import LibraryFilterBar from "@/components/library/LibraryFilterBar.vue";
import MetadataRefreshBanner from "@/components/library/MetadataRefreshBanner.vue";
import { navigateToAlbum, navigateToArtist } from "@/utils/navigate";
import IconLucideUsers from "~icons/lucide/users";
import IconLucideUserRound from "~icons/lucide/user-round";
import IconLucideDisc3 from "~icons/lucide/disc-3";
import IconLucideArrowUpDown from "~icons/lucide/arrow-up-down";
import IconLucideArrowDown from "~icons/lucide/arrow-down";
import IconLucideArrowUp from "~icons/lucide/arrow-up";
import IconLucideClipboardCheck from "~icons/lucide/clipboard-check";
import IconLucidePackage from "~icons/lucide/package";

type Mode = "artist" | "album";
type SortMode = "default" | "addedAt" | "year" | "name" | "artist" | "trackCount";
type SortOrder = "asc" | "desc";

const { t } = useI18n();
const route = useRoute();
const libraryStore = useLibraryStore();
const settingsDialog = useSettingsDialog();
const { artistAvatars } = storeToRefs(libraryStore);

const mode: Mode = route.name === "album-list" ? "album" : "artist";

const sortMode = ref<SortMode>(mode === "album" ? "addedAt" : "default");
const sortOrder = ref<SortOrder>("desc");
const searchQuery = ref("");
const albumFilters = ref<LibraryFilterParams>({});
const collapseBoxSets = ref(false);

const hasAlbumFilters = computed(
  () =>
    mode === "album" &&
    (collapseBoxSets.value ||
      Object.values(albumFilters.value).some(
        (value) => typeof value === "string" && value.trim().length > 0,
      )),
);

const sortOptions = computed<SSelectOption[]>(() =>
  mode === "album"
    ? [
        { value: "addedAt", label: t("songList.sort.byAddedAt") },
        { value: "year", label: t("songList.sort.byYear") },
        { value: "name", label: t("songList.sort.byName") },
        { value: "artist", label: t("songList.sort.byArtist") },
        { value: "trackCount", label: t("songList.sort.byTrackCount") },
      ]
    : [
        { value: "default", label: t("songList.sort.default") },
        { value: "name", label: t("songList.sort.byName") },
        { value: "trackCount", label: t("songList.sort.byTrackCount") },
      ],
);

const source = shallowRef<ArtistSummary[] | AlbumSummary[]>([]);
const loadState = ref<LibraryLoadState>("idle");
const loadError = ref<string | null>(null);
const active = ref(false);
let loadedRevision = -1;
let loadSeq = 0;

type SortableCoverItem = CoverItem & {
  artist?: string;
  year?: number;
  addedAt?: number;
};

const compareOptionalNumber = (a: number | undefined, b: number | undefined): number => {
  if (a == null && b == null) return 0;
  if (a == null) return 1;
  if (b == null) return -1;
  return sortOrder.value === "asc" ? a - b : b - a;
};

const items = computed<CoverItem[]>(() => {
  const query = searchQuery.value.trim().toLocaleLowerCase();
  const filteredSource = source.value.filter((item) => {
    if (!query) return true;
    if (mode === "artist") return (item as ArtistSummary).name.toLocaleLowerCase().includes(query);
    const album = item as AlbumSummary;
    return `${album.name}\n${album.artist}`.toLocaleLowerCase().includes(query);
  });
  const list: SortableCoverItem[] =
    mode === "artist"
      ? (filteredSource as ArtistSummary[]).map((item) => ({
          id: encodeURIComponent(item.name),
          title: item.name,
          cover: artistAvatars.value[item.name.trim().toLowerCase()] ?? item.cover,
          subtitle: t("common.totalSongs", { count: item.trackCount }),
          trackCount: item.trackCount,
        }))
      : (filteredSource as AlbumSummary[]).map((item) => ({
          id: item.id,
          title: item.name,
          cover: item.cover,
          subtitle: item.artist || item.composerSummary || t("playlist.unknownArtist"),
          badge:
            item.discCount && item.discCount > 1
              ? `${item.discCount} CD`
              : item.boxSetId && !collapseBoxSets.value
                ? t("classical.boxSets.boxSetTag")
                : undefined,
          trackCount: item.trackCount,
          artist: item.artist,
          year: item.year,
          addedAt: item.addedAt,
        }));
  if (sortMode.value === "default") return list;

  const direction = sortOrder.value === "asc" ? 1 : -1;
  list.sort((a, b) => {
    let result = 0;
    switch (sortMode.value) {
      case "addedAt":
        result = compareOptionalNumber(a.addedAt, b.addedAt);
        break;
      case "year":
        result = compareOptionalNumber(a.year, b.year);
        break;
      case "artist":
        result = (a.artist ?? "").localeCompare(b.artist ?? "") * direction;
        break;
      case "trackCount":
        result = (a.trackCount - b.trackCount) * direction;
        break;
      case "name":
        result = a.title.localeCompare(b.title) * direction;
        break;
    }
    return result || a.title.localeCompare(b.title);
  });
  return list;
});

watch(sortMode, (value) => {
  sortOrder.value = value === "name" || value === "artist" ? "asc" : "desc";
});

const config = computed(() =>
  mode === "artist"
    ? {
        title: t("artist.label"),
        countIcon: IconLucideUsers,
        countLabel: t("artist.totalArtists", { count: items.value.length }),
        emptyIcon: IconLucideUserRound,
        coverType: "artist" as const,
        minSize: 120,
        selectWidth: "w-32",
      }
    : {
        title: t("album.label"),
        countIcon: IconLucideDisc3,
        countLabel: t("common.totalAlbums", { count: items.value.length }),
        emptyIcon: IconLucideDisc3,
        coverType: "default" as const,
        minSize: 140,
        selectWidth: "w-40",
      },
);

const handleClick = (item: CoverItem): void => {
  if (mode === "artist") navigateToArtist(item.title);
  else navigateToAlbum(item.title, { albumId: item.id });
};

const openMetadataAudit = async (): Promise<void> => {
  const { default: appRouter } = await import("@/router");
  void appRouter.push({ name: "metadata-audit" });
};

const loadList = async (force = false): Promise<void> => {
  if (loadState.value === "loading" && !force) return;
  const seq = ++loadSeq;
  loadState.value = "loading";
  loadError.value = null;
  const requestedRevision = libraryStore.revision;
  const result =
    mode === "artist"
      ? await libraryStore.getArtistList()
      : hasAlbumFilters.value
        ? await libraryStore.getAlbumList({
            ...albumFilters.value,
            ...(collapseBoxSets.value ? { collapseBoxSets: true } : {}),
          })
        : await libraryStore.getAlbumList();
  if (seq !== loadSeq) return;
  if (!result.success || !result.data) {
    loadState.value = "error";
    loadError.value = result.error ?? "LIBRARY_LOAD_FAILED";
    return;
  }
  source.value = result.data;
  loadedRevision = requestedRevision;
  loadState.value = "success";
  if (mode === "artist") void libraryStore.loadArtistAvatars(result.data.map((item) => item.name));
};

watch(
  [albumFilters, collapseBoxSets],
  () => {
    if (mode === "album" && active.value) void loadList(true);
  },
  { deep: true },
);

const ensureListLoaded = (): void => {
  if (
    loadState.value === "idle" ||
    loadState.value === "error" ||
    loadedRevision !== libraryStore.revision
  )
    void loadList();
};

watch([() => libraryStore.revision, loadState], () => {
  if (active.value && loadState.value === "success" && loadedRevision !== libraryStore.revision)
    void loadList();
});
onMounted(() => {
  active.value = true;
  ensureListLoaded();
});
onActivated(() => {
  active.value = true;
  ensureListLoaded();
});
onDeactivated(() => {
  active.value = false;
});
</script>

<template>
  <div class="flex flex-col h-full">
    <div class="shrink-0 px-5 pb-2">
      <div
        class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4 mt-2 mb-4"
      >
        <div class="flex items-baseline gap-4">
          <h1 class="text-3xl font-bold text-on-surface text-balance">{{ config.title }}</h1>
          <span
            v-if="items.length > 0"
            class="flex items-center gap-1 text-sm text-on-surface-variant/50"
          >
            <component :is="config.countIcon" class="size-3.5" />
            {{ config.countLabel }}
          </span>
        </div>
        <div
          v-if="source.length > 0"
          class="flex flex-wrap items-center gap-2 text-sm text-on-surface-variant/70"
        >
          <SInput
            v-model="searchQuery"
            :placeholder="t(mode === 'album' ? 'library.searchAlbums' : 'library.searchArtists')"
            clearable
            round
            class="w-full sm:w-44 sm:focus-within:w-56"
            data-search-input
          >
            <template #prefix>
              <IconLucideSearch class="size-4 text-on-surface-variant/40 shrink-0" />
            </template>
          </SInput>
          <IconLucideArrowUpDown class="size-3.5 shrink-0" />
          <span class="shrink-0">{{ t("songList.sort.mode") }}</span>
          <div :class="[config.selectWidth, 'shrink-0']">
            <SSelect v-model="sortMode" :options="sortOptions" />
          </div>
          <SButton
            v-if="mode === 'album'"
            :type="collapseBoxSets ? 'primary' : 'default'"
            variant="secondary"
            round
            size="small"
            @click="collapseBoxSets = !collapseBoxSets"
          >
            <template #icon><IconLucidePackage class="size-3.5" /></template>
            {{ t("classical.boxSets.collapseInAlbums") }}
          </SButton>
          <SButton
            v-if="mode === 'album'"
            variant="secondary"
            round
            size="small"
            @click="openMetadataAudit"
          >
            <template #icon><IconLucideClipboardCheck class="size-3.5" /></template>
            {{ t("classical.audit.entryButton") }}
          </SButton>
          <SButton
            v-if="mode === 'album'"
            variant="secondary"
            circle
            :title="t(sortOrder === 'asc' ? 'songList.sort.asc' : 'songList.sort.desc')"
            @click="sortOrder = sortOrder === 'asc' ? 'desc' : 'asc'"
          >
            <template #icon>
              <IconLucideArrowUp v-if="sortOrder === 'asc'" />
              <IconLucideArrowDown v-else />
            </template>
          </SButton>
        </div>
      </div>
    </div>
    <MetadataRefreshBanner />
    <LibraryFilterBar v-if="mode === 'album'" v-model="albumFilters" />
    <div class="flex-1 min-h-0 flex flex-col">
      <div
        v-if="loadState === 'error'"
        role="alert"
        :title="loadError ?? undefined"
        class="flex items-center justify-center gap-3 px-5 py-4 text-sm text-on-surface-variant"
        :class="source.length > 0 ? 'shrink-0' : 'flex-1'"
      >
        <span>{{ t(source.length > 0 ? "library.refreshFailed" : "library.loadFailed") }}</span>
        <SButton variant="secondary" @click="loadList()">{{ t("common.retry") }}</SButton>
      </div>
      <CoverList
        v-if="items.length > 0"
        :items="items"
        :type="config.coverType"
        :min-size="config.minSize"
        :padding-x="20"
        :padding-bottom="24"
        @click="handleClick"
      />
      <div
        v-else-if="loadState === 'idle' || loadState === 'loading'"
        role="status"
        class="flex-1 flex items-center justify-center gap-2 text-sm text-on-surface-variant/50"
      >
        <SLoading class="size-5" />
        {{ t("common.loading") }}
      </div>
      <div v-else-if="source.length > 0 || hasAlbumFilters" class="h-full flex items-center justify-center">
        <div class="text-center text-on-surface-variant/50">
          <IconLucideSearch class="size-10 mx-auto mb-3 opacity-30" />
          <div class="text-sm">
            {{ t(mode === "album" ? "library.noMatchingAlbums" : "library.noMatchingArtists") }}
          </div>
        </div>
      </div>
      <div v-else-if="loadState === 'success'" class="h-full flex items-center justify-center">
        <div class="text-center text-on-surface-variant/50">
          <component :is="config.emptyIcon" class="size-12 mx-auto mb-3 opacity-30" />
          <div class="text-sm mb-1">
            {{ t(mode === "album" ? "library.noLocalAlbums" : "library.noLocalArtists") }}
          </div>
          <div class="text-xs mb-4 opacity-70">{{ t("library.configureHint") }}</div>
          <SButton type="primary" variant="secondary" @click="settingsDialog.show('localLibrary')">
            <template #icon><IconLucideSettings2 /></template>
            {{ t("library.openSettings") }}
          </SButton>
        </div>
      </div>
    </div>
  </div>
</template>
