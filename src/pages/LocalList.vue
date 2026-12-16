<script setup lang="ts">
defineOptions({ name: "LocalList" });

import type { CoverItem } from "@/types/artist";
import type { SSelectOption } from "@/components/ui/SSelect.vue";
import type { AlbumSummary, LibraryFilterParams } from "@shared/types/library";
import { useLibraryStore, type LibraryLoadState } from "@/stores/library";
import { useResponsiveLayout } from "@/composables/useResponsiveLayout";
import { useSettingsDialog } from "@/settings/useSettingsDialog";
import CoverList from "@/components/list/CoverList.vue";
import LibraryFilterBar from "@/components/library/LibraryFilterBar.vue";
import MetadataRefreshBanner from "@/components/library/MetadataRefreshBanner.vue";
import { navigateToAlbum } from "@/utils/navigate";
import IconLucideDisc3 from "~icons/lucide/disc-3";
import IconLucideArrowUpDown from "~icons/lucide/arrow-up-down";
import IconLucideArrowDown from "~icons/lucide/arrow-down";
import IconLucideArrowUp from "~icons/lucide/arrow-up";
import IconLucideClipboardCheck from "~icons/lucide/clipboard-check";

type SortMode = "addedAt" | "year" | "name" | "artist" | "trackCount";
type SortOrder = "asc" | "desc";

const { t } = useI18n();
const libraryStore = useLibraryStore();
const { isMobile } = useResponsiveLayout();
const settingsDialog = useSettingsDialog();

const sortMode = ref<SortMode>("addedAt");
const sortOrder = ref<SortOrder>("desc");
const searchQuery = ref("");
const albumFilters = ref<LibraryFilterParams>({});
const collapseBoxSets = ref(false);
const textCollator = new Intl.Collator(undefined, { sensitivity: "base" });

const hasAlbumFilters = computed(
  () =>
    collapseBoxSets.value ||
    Object.values(albumFilters.value).some(
      (value) => typeof value === "string" && value.trim().length > 0,
    ),
);

const sortOptions = computed<SSelectOption[]>(() => [
  { value: "addedAt", label: t("songList.sort.byAddedAt") },
  { value: "year", label: t("songList.sort.byYear") },
  { value: "name", label: t("songList.sort.byName") },
  { value: "artist", label: t("songList.sort.byArtist") },
  { value: "trackCount", label: t("songList.sort.byTrackCount") },
]);

const source = shallowRef<AlbumSummary[]>([]);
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
  const filteredSource = source.value.filter((album) => {
    if (!query) return true;
    return `${album.name}\n${album.artist}`.toLocaleLowerCase().includes(query);
  });
  const list: SortableCoverItem[] = filteredSource.map((item) => ({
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
        result = textCollator.compare(a.artist ?? "", b.artist ?? "") * direction;
        break;
      case "trackCount":
        result = (a.trackCount - b.trackCount) * direction;
        break;
      case "name":
        result = textCollator.compare(a.title, b.title) * direction;
        break;
    }
    return result || textCollator.compare(a.title, b.title);
  });
  return list;
});

watch(sortMode, (value) => {
  sortOrder.value = value === "name" || value === "artist" ? "asc" : "desc";
});

const handleClick = (item: CoverItem): void => {
  navigateToAlbum(item.title, { albumId: item.id });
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
  const result = hasAlbumFilters.value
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
};

watch(
  [albumFilters, collapseBoxSets],
  () => {
    if (active.value) void loadList(true);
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
          <h1 class="text-3xl font-bold text-on-surface text-balance">{{ t("album.label") }}</h1>
          <span
            v-if="items.length > 0"
            class="flex items-center gap-1 text-sm text-on-surface-variant/50"
          >
            <IconLucideDisc3 class="size-3.5" />
            {{ t("common.totalAlbums", { count: items.length }) }}
          </span>
        </div>
        <div
          v-if="source.length > 0"
          class="flex flex-wrap items-center gap-2 text-sm text-on-surface-variant/70"
        >
          <SInput
            v-model="searchQuery"
            :placeholder="t('library.searchAlbums')"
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
          <div class="w-40 shrink-0">
            <SSelect v-model="sortMode" :options="sortOptions" />
          </div>
          <div
            :title="t('classical.boxSets.collapseInAlbumsHint')"
            class="inline-flex h-8 cursor-pointer select-none items-center gap-2 rounded-full border border-solid px-2.5 text-xs transition-colors"
            :class="
              collapseBoxSets
                ? 'border-primary/35 bg-primary/10 text-primary font-medium'
                : 'border-on-surface/10 bg-on-surface/4 text-on-surface-variant hover:bg-on-surface/8'
            "
            @click="collapseBoxSets = !collapseBoxSets"
          >
            <span>{{ t("classical.boxSets.collapseInAlbums") }}</span>
            <SSwitch
              :model-value="collapseBoxSets"
              @click.stop
              @update:model-value="collapseBoxSets = $event"
            />
          </div>
          <SButton variant="secondary" round size="small" @click="openMetadataAudit">
            <template #icon><IconLucideClipboardCheck class="size-3.5" /></template>
            {{ t("classical.audit.entryButton") }}
          </SButton>
          <SButton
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
    <LibraryFilterBar
      v-model="albumFilters"
      :collapsible="isMobile"
      :has-items="source.length > 0 || hasAlbumFilters"
    />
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
        type="default"
        :min-size="140"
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
      <div
        v-else-if="source.length > 0 || hasAlbumFilters"
        class="h-full flex items-center justify-center"
      >
        <div class="text-center text-on-surface-variant/50">
          <IconLucideSearch class="size-10 mx-auto mb-3 opacity-30" />
          <div class="text-sm">{{ t("library.noMatchingAlbums") }}</div>
        </div>
      </div>
      <div v-else-if="loadState === 'success'" class="h-full flex items-center justify-center">
        <div class="text-center text-on-surface-variant/50">
          <IconLucideDisc3 class="size-12 mx-auto mb-3 opacity-30" />
          <div class="text-sm mb-1">{{ t("library.noLocalAlbums") }}</div>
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
