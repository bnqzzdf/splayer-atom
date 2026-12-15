<script setup lang="ts">
defineOptions({ name: "Performers" });

import type { PerformerSummary } from "@shared/types/library";
import type { SSelectOption } from "@/components/ui/SSelect.vue";
import { useLibraryStore, type LibraryLoadState } from "@/stores/library";
import { useFloatingPlayerBar } from "@/composables/useFloatingPlayerBar";
import { useSettingsDialog } from "@/settings/useSettingsDialog";
import MetadataRefreshBanner from "@/components/library/MetadataRefreshBanner.vue";
import IconArrowDown from "~icons/lucide/arrow-down";
import IconArrowUp from "~icons/lucide/arrow-up";
import IconArrowUpDown from "~icons/lucide/arrow-up-down";
import IconSearch from "~icons/lucide/search";
import IconSettings2 from "~icons/lucide/settings-2";
import IconUsers from "~icons/lucide/users";

type RoleTab = "all" | "conductor" | "ensembles" | "soloists";
type SortMode = "works" | "albums" | "tracks" | "name";
type SortOrder = "asc" | "desc";

const { t } = useI18n();
const router = useRouter();
const libraryStore = useLibraryStore();
const settingsDialog = useSettingsDialog();
const { isFloatingBar } = useFloatingPlayerBar();

const source = shallowRef<PerformerSummary[]>([]);
const loadState = ref<LibraryLoadState>("idle");
const loadError = ref<string | null>(null);
const active = ref(false);
let loadedRevision = -1;

const roleTab = ref<RoleTab>("all");
const searchQuery = ref("");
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

const roleTabs = computed(() => [
  { key: "all", label: t("classical.performers.tabAll") },
  { key: "conductor", label: t("classical.performers.tabConductors") },
  { key: "ensembles", label: t("classical.performers.tabEnsembles") },
  { key: "soloists", label: t("classical.performers.tabSoloists") },
]);

const sortOptions = computed<SSelectOption[]>(() => [
  { value: "works", label: t("classical.performers.sortWorks") },
  { value: "albums", label: t("classical.performers.sortAlbums") },
  { value: "tracks", label: t("classical.performers.sortTracks") },
  { value: "name", label: t("classical.performers.sortName") },
]);

watch(sortMode, (value) => {
  sortOrder.value = value === "name" ? "asc" : "desc";
});

const matchesRoleTab = (performer: PerformerSummary, tab: RoleTab): boolean => {
  if (tab === "all") return true;
  if (tab === "conductor") {
    return performer.primaryRole === "conductor" || performer.roles.includes("conductor");
  }
  if (tab === "ensembles") {
    return (
      performer.primaryRole === "orchestra" ||
      performer.primaryRole === "ensemble" ||
      performer.roles.includes("orchestra") ||
      performer.roles.includes("ensemble")
    );
  }
  return (
    performer.primaryRole === "soloist" ||
    performer.primaryRole === "performer" ||
    performer.roles.includes("soloist") ||
    performer.roles.includes("performer")
  );
};

const filteredItems = computed(() => {
  const q = searchQuery.value.trim().toLowerCase();
  const list = source.value.filter((item) => {
    if (!matchesRoleTab(item, roleTab.value)) return false;
    if (!q) return true;
    return `${item.name}\n${item.sortName}`.toLowerCase().includes(q);
  });
  const dir = sortOrder.value === "asc" ? 1 : -1;
  return [...list].sort((a, b) => {
    let diff = 0;
    switch (sortMode.value) {
      case "works":
        diff = (a.workCount - b.workCount) * dir;
        break;
      case "albums":
        diff = (a.albumCount - b.albumCount) * dir;
        break;
      case "tracks":
        diff = (a.trackCount - b.trackCount) * dir;
        break;
      case "name":
        diff = nameCollator.compare(a.sortName, b.sortName) * dir;
        break;
    }
    return diff || nameCollator.compare(a.sortName, b.sortName);
  });
});

interface PerformerRow {
  id: string;
  items: PerformerSummary[];
}

const performerRows = computed<PerformerRow[]>(() => {
  const cols = columnCount.value;
  const list = filteredItems.value;
  if (list.length === 0) return [];
  const rows: PerformerRow[] = [];
  for (let i = 0; i < list.length; i += cols) {
    const slice = list.slice(i, i + cols);
    rows.push({ id: slice[0]?.id ?? `__pad_${i}`, items: slice });
  }
  return rows;
});

const getPerformerRowKey = (row: PerformerRow): string => row.id;

const loadPerformers = async (): Promise<void> => {
  if (loadState.value === "loading") return;
  loadState.value = "loading";
  loadError.value = null;
  const requestedRevision = libraryStore.revision;
  const result = await libraryStore.getPerformers();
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
    void loadPerformers();
  }
};

const openPerformer = (performer: PerformerSummary): void => {
  void router.push({ name: "performer-detail", params: { id: performer.id } });
};

const onRoleTabChange = (key: string): void => {
  if (key === "conductor" || key === "ensembles" || key === "soloists") roleTab.value = key;
  else roleTab.value = "all";
};

watch([() => libraryStore.revision, loadState], () => {
  if (active.value && loadState.value === "success" && loadedRevision !== libraryStore.revision) {
    void loadPerformers();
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
            {{ t("classical.performers.title") }}
          </h1>
          <span
            v-if="filteredItems.length > 0"
            class="flex items-center gap-1 text-sm text-on-surface-variant/55"
          >
            <IconUsers class="size-3.5" />
            {{ t("classical.performers.totalCount", { count: filteredItems.length }) }}
          </span>
        </div>

        <div
          v-if="source.length > 0"
          class="flex flex-wrap items-center gap-2 text-sm text-on-surface-variant/70"
        >
          <SInput
            v-model="searchQuery"
            :placeholder="t('classical.performers.searchPlaceholder')"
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

      <div v-if="source.length > 0" class="mb-2 max-w-full overflow-x-auto sm:w-120">
        <STabs
          :model-value="roleTab"
          :tabs="roleTabs"
          type="segment"
          size="small"
          round
          @update:model-value="onRoleTabChange"
        />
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
        <SButton variant="secondary" @click="loadPerformers">{{ t("common.retry") }}</SButton>
      </div>

      <SVirtualList
        v-if="performerRows.length > 0"
        :items="performerRows"
        :item-height="128"
        item-fixed
        :buffer-size="3"
        :get-item-key="getPerformerRowKey"
        :padding-top="4"
        :padding-bottom="isFloatingBar ? 112 : 32"
        height="100%"
      >
        <template #default="{ item: row }: { item: PerformerRow }">
          <div
            class="grid px-5 pb-3"
            :style="{
              gridTemplateColumns: `repeat(${columnCount}, minmax(0, 1fr))`,
              gap: '12px',
            }"
          >
            <button
              v-for="performer in row.items"
              :key="performer.id"
              type="button"
              class="group flex h-[116px] items-center gap-3.5 rounded-2xl border border-solid border-primary/12 bg-surface-panel p-3.5 text-left transition-all duration-200 hover:border-primary/35 hover:bg-primary/6"
              @click="openPerformer(performer)"
            >
              <div
                class="flex size-14 shrink-0 items-center justify-center overflow-hidden rounded-full bg-primary/10 text-primary"
              >
                <SImg
                  v-if="performer.cover"
                  :src="performer.cover"
                  :alt="performer.name"
                  class="size-full transition-transform duration-300 group-hover:scale-105"
                />
                <IconUsers v-else class="size-6 opacity-75" />
              </div>
              <div class="min-w-0 flex-1">
                <div
                  class="line-clamp-2 break-words text-sm sm:text-base font-semibold leading-snug text-on-surface group-hover:text-primary"
                >
                  {{ performer.name }}
                </div>
                <div class="mt-1 flex flex-wrap items-center gap-1">
                  <STag
                    v-for="role in performer.roles.slice(0, 2)"
                    :key="role"
                    type="primary"
                    size="small"
                    round
                  >
                    {{ t(`classical.roles.${role}`) }}
                  </STag>
                </div>
                <div class="mt-1.5 truncate text-xs tabular-nums text-on-surface-variant/55">
                  {{ t("classical.composers.worksCount", { count: performer.workCount }) }}
                  · {{ t("classical.composers.albumsCount", { count: performer.albumCount }) }}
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
          <div class="text-sm">{{ t("classical.performers.noMatch") }}</div>
        </div>
      </div>

      <div v-else-if="loadState === 'success'" class="flex flex-1 items-center justify-center">
        <div class="text-center text-on-surface-variant/50">
          <IconUsers class="mx-auto mb-3 size-12 opacity-30" />
          <div class="mb-1 text-sm">{{ t("classical.performers.empty") }}</div>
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
