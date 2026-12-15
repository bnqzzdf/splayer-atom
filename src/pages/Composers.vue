<script setup lang="ts">
defineOptions({ name: "Composers" });

import type { ComposerSummary } from "@shared/types/library";
import type { SSelectOption } from "@/components/ui/SSelect.vue";
import { useLibraryStore, type LibraryLoadState } from "@/stores/library";
import { useFloatingPlayerBar } from "@/composables/useFloatingPlayerBar";
import { useSettingsDialog } from "@/settings/useSettingsDialog";
import MetadataRefreshBanner from "@/components/library/MetadataRefreshBanner.vue";
import IconArrowDown from "~icons/lucide/arrow-down";
import IconArrowUp from "~icons/lucide/arrow-up";
import IconArrowUpDown from "~icons/lucide/arrow-up-down";
import IconFeather from "~icons/lucide/feather";
import IconSearch from "~icons/lucide/search";
import IconSettings2 from "~icons/lucide/settings-2";

type SortMode = "works" | "recordings" | "albums" | "name" | "year";
type SortOrder = "asc" | "desc";

const { t } = useI18n();
const router = useRouter();
const libraryStore = useLibraryStore();
const settingsDialog = useSettingsDialog();
const { isFloatingBar } = useFloatingPlayerBar();

const source = shallowRef<ComposerSummary[]>([]);
const loadState = ref<LibraryLoadState>("idle");
const loadError = ref<string | null>(null);
const active = ref(false);
let loadedRevision = -1;

const searchQuery = ref("");
const selectedPeriod = ref("");
const sortMode = ref<SortMode>("works");
const sortOrder = ref<SortOrder>("desc");
const nameCollator = new Intl.Collator(undefined, { sensitivity: "base" });

const listHostRef = ref<HTMLElement | null>(null);
const { width: hostWidth } = useElementSize(listHostRef);
let lastValidWidth = 0;

const columnCount = computed(() => {
  if (hostWidth.value > 0) lastValidWidth = hostWidth.value;
  const w = hostWidth.value > 0 ? hostWidth.value : lastValidWidth;
  if (w >= 1000) return 4;
  if (w >= 740) return 3;
  if (w >= 500) return 2;
  return 1;
});

const sortOptions = computed<SSelectOption[]>(() => [
  { value: "works", label: t("classical.composers.sortWorks") },
  { value: "recordings", label: t("classical.composers.sortRecordings") },
  { value: "albums", label: t("classical.composers.sortAlbums") },
  { value: "name", label: t("classical.composers.sortName") },
  { value: "year", label: t("classical.composers.sortYear") },
]);

watch(sortMode, (value) => {
  sortOrder.value = value === "name" || value === "year" ? "asc" : "desc";
});

const periodOptions = computed(() => {
  const counts = new Map<string, number>();
  for (const item of source.value) {
    if (!item.period) continue;
    counts.set(item.period, (counts.get(item.period) ?? 0) + 1);
  }
  return [...counts.entries()].map(([period, count]) => ({ period, count }));
});

const lifeYearsText = (composer: ComposerSummary): string => {
  if (composer.birthYear && composer.deathYear) {
    return `${composer.birthYear}–${composer.deathYear}`;
  }
  if (composer.birthYear) return `${composer.birthYear}–`;
  return "";
};

const filteredItems = computed(() => {
  const q = searchQuery.value.trim().toLowerCase();
  const period = selectedPeriod.value;
  const list = source.value.filter((item) => {
    if (period && item.period !== period) return false;
    if (!q) return true;
    return `${item.name}\n${item.sortName}\n${item.period ?? ""}`.toLowerCase().includes(q);
  });
  const dir = sortOrder.value === "asc" ? 1 : -1;
  return [...list].sort((a, b) => {
    let diff = 0;
    switch (sortMode.value) {
      case "works":
        diff = (a.workCount - b.workCount) * dir;
        break;
      case "recordings":
        diff = (a.recordingCount - b.recordingCount) * dir;
        break;
      case "albums":
        diff = (a.albumCount - b.albumCount) * dir;
        break;
      case "year": {
        if (a.birthYear == null && b.birthYear == null) diff = 0;
        else if (a.birthYear == null) diff = 1;
        else if (b.birthYear == null) diff = -1;
        else diff = (a.birthYear - b.birthYear) * dir;
        break;
      }
      case "name":
        diff = nameCollator.compare(a.sortName, b.sortName) * dir;
        break;
    }
    return diff || nameCollator.compare(a.sortName, b.sortName);
  });
});

interface ComposerRow {
  id: string;
  items: ComposerSummary[];
}

const composerRows = computed<ComposerRow[]>(() => {
  const cols = columnCount.value;
  const list = filteredItems.value;
  if (list.length === 0) return [];
  const rows: ComposerRow[] = [];
  for (let i = 0; i < list.length; i += cols) {
    const slice = list.slice(i, i + cols);
    rows.push({ id: slice[0]?.id ?? `__pad_${i}`, items: slice });
  }
  return rows;
});

const getComposerRowKey = (row: ComposerRow): string => row.id;

const loadComposers = async (): Promise<void> => {
  if (loadState.value === "loading") return;
  loadState.value = "loading";
  loadError.value = null;
  const requestedRevision = libraryStore.revision;
  const result = await libraryStore.getComposers();
  if (!result.success || !result.data) {
    loadState.value = "error";
    loadError.value = result.error ?? "LIBRARY_LOAD_FAILED";
    return;
  }
  source.value = result.data;
  loadedRevision = requestedRevision;
  loadState.value = "success";
};

const ensureLoaded = (): void => {
  if (
    loadState.value === "idle" ||
    loadState.value === "error" ||
    loadedRevision !== libraryStore.revision
  ) {
    void loadComposers();
  }
};

const openComposer = (composer: ComposerSummary): void => {
  void router.push({ name: "composer-detail", params: { id: composer.id } });
};

watch([() => libraryStore.revision, loadState], () => {
  if (active.value && loadState.value === "success" && loadedRevision !== libraryStore.revision) {
    void loadComposers();
  }
});

onMounted(() => {
  active.value = true;
  ensureLoaded();
});
onActivated(() => {
  active.value = true;
  ensureLoaded();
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
            {{ t("classical.composers.title") }}
          </h1>
          <span
            v-if="filteredItems.length > 0"
            class="flex items-center gap-1 text-sm text-on-surface-variant/55"
          >
            <IconFeather class="size-3.5" />
            {{ t("classical.composers.totalCount", { count: filteredItems.length }) }}
          </span>
        </div>

        <div
          v-if="source.length > 0"
          class="flex flex-wrap items-center gap-2 text-sm text-on-surface-variant/70"
        >
          <SInput
            v-model="searchQuery"
            :placeholder="t('classical.composers.searchPlaceholder')"
            clearable
            round
            class="w-full sm:w-52 sm:focus-within:w-64"
            data-search-input
          >
            <template #prefix>
              <IconSearch class="size-4 text-on-surface-variant/40 shrink-0" />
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
        </div>
      </div>

      <div v-if="periodOptions.length > 0" class="mb-2 flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          class="rounded-full border border-solid px-3 py-1 text-xs font-medium transition-colors"
          :class="
            selectedPeriod === ''
              ? 'border-primary/40 bg-primary/14 text-primary'
              : 'border-on-surface/15 bg-on-surface/3 text-on-surface-variant hover:text-on-surface'
          "
          @click="selectedPeriod = ''"
        >
          {{ t("classical.composers.allPeriods") }}
        </button>
        <button
          v-for="item in periodOptions"
          :key="item.period"
          type="button"
          class="rounded-full border border-solid px-3 py-1 text-xs font-medium transition-colors"
          :class="
            selectedPeriod === item.period
              ? 'border-primary/40 bg-primary/14 text-primary'
              : 'border-on-surface/15 bg-on-surface/3 text-on-surface-variant hover:text-on-surface'
          "
          @click="selectedPeriod = selectedPeriod === item.period ? '' : item.period"
        >
          {{ item.period }}
          <span class="ml-1 tabular-nums opacity-65">{{ item.count }}</span>
        </button>
      </div>
    </div>

    <MetadataRefreshBanner />

    <div ref="listHostRef" class="flex min-h-0 flex-1 flex-col">
      <div
        v-if="loadState === 'error'"
        role="alert"
        :title="loadError ?? undefined"
        class="flex items-center justify-center gap-3 px-5 py-4 text-sm text-on-surface-variant"
        :class="source.length > 0 ? 'shrink-0' : 'flex-1'"
      >
        <span>{{ t(source.length > 0 ? "library.refreshFailed" : "library.loadFailed") }}</span>
        <SButton variant="secondary" @click="loadComposers">{{ t("common.retry") }}</SButton>
      </div>

      <SVirtualList
        v-if="composerRows.length > 0"
        :items="composerRows"
        :item-height="128"
        item-fixed
        :buffer-size="3"
        :get-item-key="getComposerRowKey"
        :padding-top="4"
        :padding-bottom="isFloatingBar ? 112 : 32"
        height="100%"
      >
        <template #default="{ item: row }: { item: ComposerRow }">
          <div
            class="grid px-5 pb-3"
            :style="{
              gridTemplateColumns: `repeat(${columnCount}, minmax(0, 1fr))`,
              gap: '12px',
            }"
          >
            <button
              v-for="composer in row.items"
              :key="composer.id"
              type="button"
              class="group flex h-[116px] items-center gap-3.5 rounded-2xl border border-solid border-primary/12 bg-surface-panel p-3.5 text-left transition-all duration-200 hover:border-primary/35 hover:bg-primary/6"
              @click="openComposer(composer)"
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
                <IconFeather v-else class="size-7 opacity-75" />
              </div>
              <div class="min-w-0 flex-1">
                <div
                  class="line-clamp-2 break-words text-base font-semibold leading-snug text-on-surface group-hover:text-primary"
                >
                  {{ composer.name }}
                </div>
                <div
                  v-if="composer.period || lifeYearsText(composer)"
                  class="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-on-surface-variant/70"
                >
                  <span v-if="lifeYearsText(composer)" class="tabular-nums">
                    {{ lifeYearsText(composer) }}
                  </span>
                  <span
                    v-if="composer.period"
                    class="rounded bg-on-surface/7 px-1.5 py-0.5 text-[11px]"
                  >
                    {{ composer.period }}
                  </span>
                </div>
                <div class="mt-1.5 truncate text-xs tabular-nums text-on-surface-variant/55">
                  {{ t("classical.composers.worksCount", { count: composer.workCount }) }}
                  · {{ t("classical.composers.recordingsCount", { count: composer.recordingCount }) }}
                  · {{ t("classical.composers.albumsCount", { count: composer.albumCount }) }}
                </div>
              </div>
            </button>
          </div>
        </template>
      </SVirtualList>

      <div
        v-else-if="loadState === 'idle' || loadState === 'loading'"
        role="status"
        class="flex flex-1 items-center justify-center gap-2 text-sm text-on-surface-variant/50"
      >
        <SLoading class="size-5" />
        {{ t("common.loading") }}
      </div>

      <div v-else-if="source.length > 0" class="flex flex-1 items-center justify-center">
        <div class="text-center text-on-surface-variant/50">
          <IconSearch class="mx-auto mb-3 size-10 opacity-30" />
          <div class="text-sm">{{ t("classical.composers.noMatch") }}</div>
        </div>
      </div>

      <div v-else-if="loadState === 'success'" class="flex flex-1 items-center justify-center">
        <div class="text-center text-on-surface-variant/50">
          <IconFeather class="mx-auto mb-3 size-12 opacity-30" />
          <div class="mb-1 text-sm">{{ t("classical.composers.empty") }}</div>
          <div class="mb-4 text-xs opacity-70">{{ t("library.configureHint") }}</div>
          <SButton type="primary" variant="secondary" @click="settingsDialog.show('localLibrary')">
            <template #icon><IconSettings2 /></template>
            {{ t("library.openSettings") }}
          </SButton>
        </div>
      </div>
    </div>
  </div>
</template>
