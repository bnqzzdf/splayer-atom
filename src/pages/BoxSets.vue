<script setup lang="ts">
defineOptions({ name: "BoxSets" });

import type { BoxSetSource, BoxSetSummary } from "@shared/types/library";
import type { SSelectOption } from "@/components/ui/SSelect.vue";
import { useLibraryStore, type LibraryLoadState } from "@/stores/library";
import { useFloatingPlayerBar } from "@/composables/useFloatingPlayerBar";
import { useSettingsDialog } from "@/settings/useSettingsDialog";
import { formatTime } from "@/utils/time";
import MetadataRefreshBanner from "@/components/library/MetadataRefreshBanner.vue";
import CreateBoxSetDialog from "@/components/modals/CreateBoxSetDialog.vue";
import IconArrowDown from "~icons/lucide/arrow-down";
import IconArrowUp from "~icons/lucide/arrow-up";
import IconArrowUpDown from "~icons/lucide/arrow-up-down";
import IconBookOpen from "~icons/lucide/book-open";
import IconPackage from "~icons/lucide/package";
import IconPlus from "~icons/lucide/plus";
import IconSearch from "~icons/lucide/search";
import IconSettings2 from "~icons/lucide/settings-2";

type SortMode = "discs" | "title" | "tracks" | "duration";
type SortOrder = "asc" | "desc";

const { t } = useI18n();
const router = useRouter();
const libraryStore = useLibraryStore();
const settingsDialog = useSettingsDialog();
const { isFloatingBar } = useFloatingPlayerBar();

const source = shallowRef<BoxSetSummary[]>([]);
const loadState = ref<LibraryLoadState>("idle");
const loadError = ref<string | null>(null);
const active = ref(false);
let loadedRevision = -1;
let loadSeq = 0;

const searchQuery = ref("");
const sortMode = ref<SortMode>("discs");
const sortOrder = ref<SortOrder>("desc");
const createOpen = ref(false);

const sortOptions = computed<SSelectOption[]>(() => [
  { value: "discs", label: t("classical.boxSets.sortDiscs") },
  { value: "title", label: t("classical.boxSets.sortTitle") },
  { value: "tracks", label: t("classical.boxSets.sortTracks") },
  { value: "duration", label: t("classical.boxSets.sortDuration") },
]);

watch(sortMode, (value) => {
  sortOrder.value = value === "title" ? "asc" : "desc";
});

const sourceLabel = (kind: BoxSetSource): string => {
  switch (kind) {
    case "auto-dir":
      return t("classical.boxSets.sourceAutoDir");
    case "auto-series":
      return t("classical.boxSets.sourceAutoSeries");
    case "manual":
      return t("classical.boxSets.sourceManual");
  }
};

const filteredBoxSets = computed<BoxSetSummary[]>(() => {
  const q = searchQuery.value.trim().toLowerCase();
  const list = q
    ? source.value.filter((item) =>
        [item.title, item.label, item.catalogNumber, item.composerSummary, item.yearRange]
          .filter(Boolean)
          .join("\n")
          .toLowerCase()
          .includes(q),
      )
    : source.value;

  const dir = sortOrder.value === "asc" ? 1 : -1;
  return [...list].sort((a, b) => {
    let diff = 0;
    switch (sortMode.value) {
      case "discs":
        diff = (a.discCount - b.discCount) * dir;
        break;
      case "tracks":
        diff = (a.trackCount - b.trackCount) * dir;
        break;
      case "duration":
        diff = (a.totalDurationMs - b.totalDurationMs) * dir;
        break;
      case "title":
        diff = (a.sortTitle || a.title).localeCompare(b.sortTitle || b.title) * dir;
        break;
    }
    return diff || a.title.localeCompare(b.title);
  });
});

const loadBoxSets = async (): Promise<void> => {
  const seq = ++loadSeq;
  loadState.value = "loading";
  loadError.value = null;
  const requestedRevision = libraryStore.revision;
  const result = await libraryStore.getBoxSets();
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

const openBoxSet = (boxSet: BoxSetSummary): void => {
  void router.push({ name: "box-set-detail", params: { id: boxSet.id } });
};

const handleBoxSetCreated = async (boxSet: BoxSetSummary | null): Promise<void> => {
  await loadBoxSets();
  if (boxSet?.id) openBoxSet(boxSet);
};

watch([() => libraryStore.revision, loadState], () => {
  if (active.value && loadState.value === "success" && loadedRevision !== libraryStore.revision) {
    void loadBoxSets();
  }
});

onMounted(() => {
  active.value = true;
  void loadBoxSets();
});
onActivated(() => {
  active.value = true;
  if (
    loadState.value === "idle" ||
    loadState.value === "error" ||
    loadedRevision !== libraryStore.revision
  ) {
    void loadBoxSets();
  }
});
onDeactivated(() => {
  active.value = false;
});
</script>

<template>
  <div class="flex h-full flex-col">
    <div class="shrink-0 px-5 pb-2">
      <div
        class="mt-2 mb-3 flex flex-col justify-between gap-3 sm:flex-row sm:items-center sm:gap-4"
      >
        <div class="flex items-baseline gap-4">
          <h1 class="text-3xl font-bold text-on-surface text-balance">
            {{ t("classical.boxSets.title") }}
          </h1>
          <span
            v-if="filteredBoxSets.length > 0"
            class="flex items-center gap-1 text-sm text-on-surface-variant/55"
          >
            <IconPackage class="size-3.5" />
            {{ t("classical.boxSets.totalCount", { count: filteredBoxSets.length }) }}
          </span>
        </div>

        <div class="flex flex-wrap items-center gap-2 text-sm text-on-surface-variant/70">
          <SInput
            v-model="searchQuery"
            :placeholder="t('classical.boxSets.searchPlaceholder')"
            clearable
            round
            class="w-full sm:w-52 sm:focus-within:w-64"
            data-search-input
          >
            <template #prefix>
              <IconSearch class="size-4 shrink-0 text-on-surface-variant/40" />
            </template>
          </SInput>
          <IconArrowUpDown class="size-3.5 shrink-0" />
          <div class="w-36 shrink-0">
            <SSelect v-model="sortMode" :options="sortOptions" />
          </div>
          <SButton
            variant="secondary"
            circle
            :title="t(sortOrder === 'asc' ? 'songList.sort.asc' : 'songList.sort.desc')"
            @click="sortOrder = sortOrder === 'asc' ? 'desc' : 'asc'"
          >
            <template #icon>
              <IconArrowUp v-if="sortOrder === 'asc'" />
              <IconArrowDown v-else />
            </template>
          </SButton>
          <SButton
            type="primary"
            variant="secondary"
            round
            data-testid="create-box-set-btn"
            @click="createOpen = true"
          >
            <template #icon><IconPlus class="size-4" /></template>
            {{ t("classical.boxSets.createAction") }}
          </SButton>
        </div>
      </div>
    </div>

    <MetadataRefreshBanner />

    <div class="flex min-h-0 flex-1 flex-col">
      <div
        v-if="loadState === 'error'"
        role="alert"
        :title="loadError ?? undefined"
        class="flex items-center justify-center gap-3 px-5 py-4 text-sm text-on-surface-variant"
        :class="source.length > 0 ? 'shrink-0' : 'flex-1'"
      >
        <span>{{ t(source.length > 0 ? "library.refreshFailed" : "library.loadFailed") }}</span>
        <SButton variant="secondary" @click="loadBoxSets">{{ t("common.retry") }}</SButton>
      </div>

      <div
        v-if="filteredBoxSets.length > 0"
        class="flex-1 overflow-y-auto px-5 pt-1"
        :class="isFloatingBar ? 'pb-28' : 'pb-8'"
      >
        <div class="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          <article
            v-for="boxSet in filteredBoxSets"
            :key="boxSet.id"
            role="button"
            tabindex="0"
            class="group flex cursor-pointer flex-col overflow-hidden rounded-2xl border border-solid border-primary/14 bg-surface-panel transition-all hover:border-primary/40 hover:bg-primary/5"
            @click="openBoxSet(boxSet)"
            @keydown.enter="openBoxSet(boxSet)"
          >
            <div class="relative aspect-square w-full overflow-hidden bg-on-surface/6">
              <SImg
                v-if="boxSet.cover"
                :src="boxSet.cover"
                :alt="boxSet.title"
                class="size-full transition-transform duration-300 group-hover:scale-103"
              />
              <div
                v-else
                class="flex size-full items-center justify-center text-on-surface-variant/30"
              >
                <IconPackage class="size-16" />
              </div>
              <div class="absolute top-2.5 left-2.5 flex flex-wrap items-center gap-1.5">
                <span
                  class="rounded-full bg-black/72 px-2.5 py-0.5 text-xs font-semibold tabular-nums text-white backdrop-blur-md"
                >
                  {{ t("classical.boxSets.discsBadge", { count: boxSet.discCount }) }}
                </span>
                <span
                  v-if="boxSet.hasBooklet"
                  class="inline-flex items-center gap-1 rounded-full bg-primary/88 px-2 py-0.5 text-[11px] font-medium text-white backdrop-blur-md"
                >
                  <IconBookOpen class="size-3" />
                  {{ t("classical.boxSets.bookletBadge") }}
                </span>
              </div>
              <span
                class="absolute right-2.5 bottom-2.5 rounded-full bg-black/62 px-2 py-0.5 text-[11px] text-white/90 backdrop-blur-md"
              >
                {{ sourceLabel(boxSet.source) }}
              </span>
            </div>

            <div class="flex flex-1 flex-col gap-1.5 p-3.5">
              <h2
                class="line-clamp-2 break-words text-base font-semibold leading-snug text-on-surface group-hover:text-primary"
                :title="boxSet.title"
              >
                {{ boxSet.title }}
              </h2>
              <div
                v-if="boxSet.composerSummary"
                class="truncate text-xs text-on-surface-variant/80"
              >
                {{ boxSet.composerSummary }}
              </div>
              <div class="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-on-surface-variant/60">
                <span>{{ t("classical.boxSets.albumsCount", { count: boxSet.albumCount }) }}</span>
                <span>·</span>
                <span class="tabular-nums">
                  {{ t("common.totalSongs", { count: boxSet.trackCount }) }}
                </span>
                <template v-if="boxSet.totalDurationMs > 0">
                  <span>·</span>
                  <span class="tabular-nums">{{ formatTime(boxSet.totalDurationMs) }}</span>
                </template>
              </div>
              <div
                v-if="boxSet.label || boxSet.yearRange || boxSet.formats.length"
                class="mt-auto flex flex-wrap items-center gap-1.5 pt-1.5"
              >
                <STag
                  v-for="fmt in boxSet.formats.slice(0, 2)"
                  :key="fmt"
                  type="primary"
                  size="small"
                  round
                >
                  {{ fmt }}
                </STag>
                <span
                  v-if="boxSet.yearRange"
                  class="text-[11px] tabular-nums text-on-surface-variant/65"
                >
                  {{ boxSet.yearRange }}
                </span>
                <span v-if="boxSet.label" class="truncate text-[11px] text-on-surface-variant/65">
                  · {{ boxSet.label }}
                </span>
              </div>
            </div>
          </article>
        </div>
      </div>

      <div
        v-else-if="loadState === 'idle' || loadState === 'loading'"
        role="status"
        class="flex flex-1 items-center justify-center gap-2 text-sm text-on-surface-variant/50"
      >
        <SLoading class="size-5" />
        {{ t("common.loading") }}
      </div>

      <div v-else-if="searchQuery.trim()" class="flex flex-1 items-center justify-center">
        <div class="text-center text-on-surface-variant/50">
          <IconSearch class="mx-auto mb-3 size-10 opacity-30" />
          <div class="text-sm">{{ t("classical.boxSets.noMatch") }}</div>
        </div>
      </div>

      <div v-else-if="loadState === 'success'" class="flex flex-1 items-center justify-center">
        <div class="text-center text-on-surface-variant/50">
          <IconPackage class="mx-auto mb-3 size-12 opacity-30" />
          <div class="mb-1 text-sm">{{ t("classical.boxSets.empty") }}</div>
          <div class="mb-4 text-xs opacity-70">{{ t("library.configureHint") }}</div>
          <div class="flex flex-wrap items-center justify-center gap-2">
            <SButton type="primary" variant="secondary" round @click="createOpen = true">
              <template #icon><IconPlus class="size-4" /></template>
              {{ t("classical.boxSets.createAction") }}
            </SButton>
            <SButton variant="secondary" round @click="settingsDialog.show('localLibrary')">
              <template #icon><IconSettings2 /></template>
              {{ t("library.openSettings") }}
            </SButton>
          </div>
        </div>
      </div>
    </div>

    <CreateBoxSetDialog v-model:open="createOpen" @created="handleBoxSetCreated" />
  </div>
</template>
