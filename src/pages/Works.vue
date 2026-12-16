<script setup lang="ts">
defineOptions({ name: "Works" });

import type { LibraryFilterParams, WorkSummary } from "@shared/types/library";
import type { SSelectOption } from "@/components/ui/SSelect.vue";
import { useLibraryStore, type LibraryLoadState } from "@/stores/library";
import { useFloatingPlayerBar } from "@/composables/useFloatingPlayerBar";
import { useResponsiveLayout } from "@/composables/useResponsiveLayout";
import { useSettingsDialog } from "@/settings/useSettingsDialog";
import LibraryFilterBar from "@/components/library/LibraryFilterBar.vue";
import MetadataRefreshBanner from "@/components/library/MetadataRefreshBanner.vue";
import IconArrowDown from "~icons/lucide/arrow-down";
import IconArrowUp from "~icons/lucide/arrow-up";
import IconArrowUpDown from "~icons/lucide/arrow-up-down";
import IconChevronRight from "~icons/lucide/chevron-right";
import IconClipboardCheck from "~icons/lucide/clipboard-check";
import IconLayers from "~icons/lucide/layers";
import IconSearch from "~icons/lucide/search";
import IconSettings2 from "~icons/lucide/settings-2";

type SortMode = "recordings" | "composer" | "catalog" | "title";
type SortOrder = "asc" | "desc";

const { t } = useI18n();
const router = useRouter();
const libraryStore = useLibraryStore();
const { isMobile } = useResponsiveLayout();
const settingsDialog = useSettingsDialog();
const { isFloatingBar } = useFloatingPlayerBar();

const source = shallowRef<WorkSummary[]>([]);
const loadState = ref<LibraryLoadState>("idle");
const loadError = ref<string | null>(null);
const active = ref(false);
let loadedRevision = -1;
let loadSeq = 0;

const filters = ref<LibraryFilterParams>({});
const searchQuery = ref("");
const sortMode = ref<SortMode>("recordings");
const sortOrder = ref<SortOrder>("desc");
const textCollator = new Intl.Collator(undefined, { sensitivity: "base" });

const sortOptions = computed<SSelectOption[]>(() => [
  { value: "recordings", label: t("classical.works.sortRecordings") },
  { value: "composer", label: t("classical.works.sortComposer") },
  { value: "catalog", label: t("classical.works.sortCatalog") },
  { value: "title", label: t("classical.works.sortTitle") },
]);

watch(sortMode, (value) => {
  sortOrder.value = value === "recordings" ? "desc" : "asc";
});

const hasActiveFilters = computed(() =>
  Object.values(filters.value).some((value) => typeof value === "string" && value.trim().length > 0),
);

const queryParams = computed<LibraryFilterParams>(() => {
  const params: LibraryFilterParams = { ...filters.value };
  const q = searchQuery.value.trim();
  if (q) params.q = q;
  return params;
});

const sortedWorks = computed(() => {
  const dir = sortOrder.value === "asc" ? 1 : -1;
  return [...source.value].sort((a, b) => {
    let diff = 0;
    switch (sortMode.value) {
      case "recordings":
        diff = (a.recordingCount - b.recordingCount) * dir;
        break;
      case "composer":
        diff = textCollator.compare(a.composerName ?? "", b.composerName ?? "") * dir;
        break;
      case "catalog":
        diff =
          textCollator.compare(
            a.catalogSortKey ?? a.catalogNumber ?? "",
            b.catalogSortKey ?? b.catalogNumber ?? "",
          ) * dir;
        break;
      case "title":
        diff = textCollator.compare(a.title, b.title) * dir;
        break;
    }
    return diff || textCollator.compare(a.title, b.title);
  });
});

const loadWorks = async (): Promise<void> => {
  const seq = ++loadSeq;
  loadState.value = "loading";
  loadError.value = null;
  const requestedRevision = libraryStore.revision;
  const params = queryParams.value;
  const hasParams = Object.keys(params).length > 0;
  const result = await libraryStore.getWorks(hasParams ? params : undefined);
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

const debouncedLoadWorks = useDebounceFn(() => void loadWorks(), 180);

const openWork = (work: WorkSummary): void => {
  void router.push({ name: "work-detail", params: { id: work.id } });
};

const openComposer = (composerId?: string): void => {
  if (!composerId) return;
  void router.push({ name: "composer-detail", params: { id: composerId } });
};

watch(filters, () => void loadWorks(), { deep: true });
watch(searchQuery, () => debouncedLoadWorks());

watch([() => libraryStore.revision, loadState], () => {
  if (active.value && loadState.value === "success" && loadedRevision !== libraryStore.revision) {
    void loadWorks();
  }
});

onMounted(() => {
  active.value = true;
  void loadWorks();
});
onActivated(() => {
  active.value = true;
  if (loadState.value === "idle" || loadState.value === "error" || loadedRevision !== libraryStore.revision) {
    void loadWorks();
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
            {{ t("classical.works.title") }}
          </h1>
          <span
            v-if="sortedWorks.length > 0"
            class="flex items-center gap-1 text-sm text-on-surface-variant/55"
          >
            <IconLayers class="size-3.5" />
            {{ t("classical.works.totalCount", { count: sortedWorks.length }) }}
          </span>
        </div>

        <div class="flex flex-wrap items-center gap-2 text-sm text-on-surface-variant/70">
          <SInput
            v-model="searchQuery"
            :placeholder="t('classical.works.searchPlaceholder')"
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
          <div class="w-40 shrink-0">
            <SSelect v-model="sortMode" :options="sortOptions" />
          </div>
          <SButton
            variant="secondary"
            round
            size="small"
            @click="router.push({ name: 'metadata-audit' })"
          >
            <template #icon><IconClipboardCheck class="size-3.5" /></template>
            {{ t("classical.audit.entryButton") }}
          </SButton>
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
    </div>

    <MetadataRefreshBanner />
    <LibraryFilterBar
      v-model="filters"
      :collapsible="isMobile"
      :has-items="source.length > 0 || hasActiveFilters"
    />

    <div class="flex min-h-0 flex-1 flex-col">
      <div
        v-if="loadState === 'error'"
        role="alert"
        :title="loadError ?? undefined"
        class="flex items-center justify-center gap-3 px-5 py-4 text-sm text-on-surface-variant"
        :class="source.length > 0 ? 'shrink-0' : 'flex-1'"
      >
        <span>{{ t(source.length > 0 ? "library.refreshFailed" : "library.loadFailed") }}</span>
        <SButton variant="secondary" @click="loadWorks">{{ t("common.retry") }}</SButton>
      </div>

      <SVirtualList
        v-if="sortedWorks.length > 0"
        :items="sortedWorks"
        :item-height="92"
        :get-item-key="(item: WorkSummary) => item.id"
        :padding-bottom="isFloatingBar ? 112 : 32"
        height="100%"
      >
        <template #default="{ item: work }: { item: WorkSummary }">
          <div class="px-5 pb-2.5">
            <div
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
                <IconLayers class="size-6 opacity-75" />
              </div>

              <div class="min-w-0 flex-1">
                <div class="flex flex-wrap items-center gap-1.5">
                  <button
                    v-if="work.composerName"
                    type="button"
                    class="text-xs font-semibold text-primary hover:underline"
                    @click.stop="openComposer(work.composerId)"
                  >
                    {{ work.composerName }}
                  </button>
                  <STag v-if="work.catalogNumber" type="primary" size="small" round>
                    {{ work.catalogNumber }}
                  </STag>
                  <STag type="default" size="small" round>
                    {{ t("classical.works.recordingsBadge", { count: work.recordingCount }) }}
                  </STag>
                  <STag v-for="fmt in work.formats.slice(0, 3)" :key="fmt" type="default" size="small" round>
                    {{ fmt }}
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

              <IconChevronRight class="size-4 shrink-0 text-on-surface-variant/35 group-hover:text-primary" />
            </div>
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

      <div v-else-if="hasActiveFilters || searchQuery.trim()" class="flex flex-1 items-center justify-center">
        <div class="text-center text-on-surface-variant/50">
          <IconSearch class="mx-auto mb-3 size-10 opacity-30" />
          <div class="text-sm">{{ t("classical.works.noMatch") }}</div>
        </div>
      </div>

      <div v-else-if="loadState === 'success'" class="flex flex-1 items-center justify-center">
        <div class="text-center text-on-surface-variant/50">
          <IconLayers class="mx-auto mb-3 size-12 opacity-30" />
          <div class="mb-1 text-sm">{{ t("classical.works.empty") }}</div>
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
