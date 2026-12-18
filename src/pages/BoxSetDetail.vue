<script setup lang="ts">
import type {
  BoxSetDetail,
  BoxSetDiscItem,
  BoxSetSource,
  BoxSetWorkEntry,
} from "@shared/types/library";
import { createReusableTemplate } from "@vueuse/core";
import { libraryClient } from "@/core/libraryClient";
import { useLibraryStore } from "@/stores/library";
import { useFloatingPlayerBar } from "@/composables/useFloatingPlayerBar";
import { toast } from "@/composables/useToast";
import { navigateToAlbum } from "@/utils/navigate";
import { formatTime } from "@/utils/time";
import * as player from "@/core/player";
import MaterialViewerDialog from "@/components/library/MaterialViewerDialog.vue";
import IconBookOpen from "~icons/lucide/book-open";
import IconChevronDown from "~icons/lucide/chevron-down";
import IconDisc3 from "~icons/lucide/disc-3";
import IconLayers from "~icons/lucide/layers";
import IconListEnd from "~icons/lucide/list-end";
import IconListMusic from "~icons/lucide/list-music";
import IconPackage from "~icons/lucide/package";
import IconPencil from "~icons/lucide/pencil";
import IconPlay from "~icons/lucide/play";
import IconRefreshCw from "~icons/lucide/refresh-cw";
import IconSearch from "~icons/lucide/search";
import IconTriangleAlert from "~icons/lucide/triangle-alert";
import IconUngroup from "~icons/lucide/ungroup";

type ViewTab = "jackets" | "works";

const { t } = useI18n();
const route = useRoute();
const router = useRouter();
const libraryStore = useLibraryStore();
const { isFloatingBar } = useFloatingPlayerBar();

const boxSetId = computed(() => decodeURIComponent(String(route.params.id ?? "")));
const [DefineDiscCard, DiscCard] = createReusableTemplate<{ disc: BoxSetDiscItem }>({
  inheritAttrs: false,
});
const detail = shallowRef<BoxSetDetail | null>(null);
const loading = ref(false);
const error = ref("");
const activeTab = ref<ViewTab>("jackets");
const selectedSection = ref<string>("all");
const collapsedSections = ref<Set<string>>(new Set());
const searchQuery = ref("");
const materialViewerOpen = ref(false);
const renameOpen = ref(false);
const renameTitle = ref("");
const dissolveOpen = ref(false);
const overrideSubmitting = ref(false);
const playingWorkKey = ref<string | null>(null);
let loadSeq = 0;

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

const loadDetail = async (): Promise<void> => {
  const id = boxSetId.value;
  if (!id) return;
  const seq = ++loadSeq;
  loading.value = true;
  error.value = "";
  const result = await libraryStore.getBoxSetDetail(id);
  if (seq !== loadSeq) return;
  loading.value = false;
  if (!result.success || !result.data) {
    detail.value = null;
    error.value = result.error ?? "NOT_FOUND";
    return;
  }
  detail.value = result.data;
};

watch(
  boxSetId,
  () => {
    activeTab.value = "jackets";
    selectedSection.value = "all";
    collapsedSections.value = new Set();
    searchQuery.value = "";
    void loadDetail();
  },
  { immediate: true },
);

watch(
  () => libraryStore.revision,
  () => {
    if (detail.value) void loadDetail();
  },
);

const discWorksIndex = computed(() => {
  const map = new Map<string, string[]>();
  for (const work of detail.value?.works ?? []) {
    const list = map.get(work.albumId) ?? [];
    list.push(
      [work.title, work.composerName, work.catalogNumber, work.discLabel]
        .filter(Boolean)
        .join(" "),
    );
    map.set(work.albumId, list);
  }
  return map;
});

interface BoxSetSectionGroup {
  key: string;
  title: string;
  discs: BoxSetDiscItem[];
  minDisc: number;
  maxDisc: number;
  totalDurationMs: number;
}

const buildSectionGroups = (discs: BoxSetDiscItem[]): BoxSetSectionGroup[] => {
  const map = new Map<
    string,
    {
      title: string;
      order: number;
      discs: BoxSetDiscItem[];
      minDisc: number;
      maxDisc: number;
      totalDurationMs: number;
    }
  >();
  for (const disc of discs) {
    const raw = disc.sectionTitle?.trim() || "";
    const key = raw || "__other__";
    const title = raw || t("classical.boxSets.otherSection");
    const order = disc.sectionOrder ?? (raw ? Number.MAX_SAFE_INTEGER - 1 : Number.MAX_SAFE_INTEGER);
    const existing = map.get(key);
    if (existing) {
      existing.discs.push(disc);
      existing.minDisc = Math.min(existing.minDisc, disc.discOrder);
      existing.maxDisc = Math.max(existing.maxDisc, disc.discOrder);
      existing.totalDurationMs += disc.durationMs;
      existing.order = Math.min(existing.order, order);
    } else {
      map.set(key, {
        title,
        order,
        discs: [disc],
        minDisc: disc.discOrder,
        maxDisc: disc.discOrder,
        totalDurationMs: disc.durationMs,
      });
    }
  }
  return [...map.entries()]
    .sort((a, b) => a[1].order - b[1].order || a[1].minDisc - b[1].minDisc)
    .map(([key, item]) => ({
      key,
      title: item.title,
      discs: item.discs,
      minDisc: item.minDisc,
      maxDisc: item.maxDisc,
      totalDurationMs: item.totalDurationMs,
    }));
};

const namedSectionCount = computed(
  () =>
    new Set(
      (detail.value?.discs ?? [])
        .map((d) => d.sectionTitle?.trim())
        .filter((v): v is string => Boolean(v)),
    ).size,
);

const hasSections = computed(() => namedSectionCount.value >= 2);

const allSections = computed<BoxSetSectionGroup[]>(() =>
  hasSections.value ? buildSectionGroups(detail.value?.discs ?? []) : [],
);

const discSectionKey = (disc: BoxSetDiscItem): string => disc.sectionTitle?.trim() || "__other__";

const toggleSectionCollapse = (key: string): void => {
  const next = new Set(collapsedSections.value);
  if (next.has(key)) next.delete(key);
  else next.add(key);
  collapsedSections.value = next;
};

const filteredDiscs = computed<BoxSetDiscItem[]>(() => {
  const discs = detail.value?.discs ?? [];
  const sectionScoped =
    hasSections.value && selectedSection.value !== "all"
      ? discs.filter((disc) => discSectionKey(disc) === selectedSection.value)
      : discs;
  const q = searchQuery.value.trim().toLowerCase();
  if (!q) return sectionScoped;
  return sectionScoped.filter((disc) => {
    const workText = (discWorksIndex.value.get(disc.albumId) ?? []).join(" ");
    const haystack = [
      String(disc.discOrder),
      `cd ${disc.discOrder}`,
      `disc ${disc.discOrder}`,
      `第${disc.discOrder}碟`,
      disc.discLabel,
      disc.sectionTitle,
      disc.title,
      disc.dirName,
      disc.composerSummary,
      disc.year ? String(disc.year) : "",
      workText,
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
    return haystack.includes(q);
  });
});

const visibleSectionGroups = computed<BoxSetSectionGroup[]>(() =>
  hasSections.value && selectedSection.value === "all"
    ? buildSectionGroups(filteredDiscs.value)
    : [],
);

const filteredWorks = computed<BoxSetWorkEntry[]>(() => {
  const works = detail.value?.works ?? [];
  const sectionScoped =
    hasSections.value && selectedSection.value !== "all"
      ? works.filter((work) => (work.sectionTitle?.trim() || "__other__") === selectedSection.value)
      : works;
  const q = searchQuery.value.trim().toLowerCase();
  if (!q) return sectionScoped;
  return sectionScoped.filter((work) => {
    const haystack = [
      String(work.discOrder),
      `cd ${work.discOrder}`,
      `disc ${work.discOrder}`,
      work.discLabel,
      work.sectionTitle,
      work.title,
      work.composerName,
      work.catalogNumber,
      work.albumTitle,
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
    return haystack.includes(q);
  });
});

const tabs = computed(() => [
  {
    key: "jackets" satisfies ViewTab,
    label: `${t("classical.boxSets.tabJackets")} (${filteredDiscs.value.length})`,
  },
  {
    key: "works" satisfies ViewTab,
    label: `${t("classical.boxSets.tabWorks")} (${filteredWorks.value.length})`,
  },
]);

const onTabChange = (key: string): void => {
  activeTab.value = key === "works" ? "works" : "jackets";
};

const primaryMaterialCount = computed(
  () => (detail.value?.materials ?? []).filter((item) => item.tier === "primary").length,
);

const materialBadgeCount = computed(
  () => primaryMaterialCount.value || (detail.value?.materials.length ?? 0),
);

const openDiscAlbum = (disc: BoxSetDiscItem): void => {
  navigateToAlbum(disc.title, { source: "local", albumId: disc.albumId });
};

const openWorkDetail = (workId: string): void => {
  void router.push({ name: "work-detail", params: { id: workId } });
};

const openComposerDetail = (composerId?: string): void => {
  if (!composerId) return;
  void router.push({ name: "composer-detail", params: { id: composerId } });
};

const playWorkEntry = async (
  entry: BoxSetWorkEntry,
  action: "replace" | "play-next" | "append",
): Promise<void> => {
  const key = `${entry.albumId}:${entry.workId}:${action}`;
  if (playingWorkKey.value) return;
  playingWorkKey.value = key;
  try {
    let tracks = entry.tracks ?? [];
    if (tracks.length === 0 && entry.trackIds.length > 0) {
      const res = await libraryClient.getTracksByIds(entry.trackIds);
      if (res.success && res.data) {
        const byId = new Map(res.data.map((track) => [track.id, track]));
        tracks = entry.trackIds
          .map((id) => byId.get(id))
          .filter((track): track is NonNullable<typeof track> => track !== undefined);
      }
    }
    if (tracks.length === 0) return;
    await player.playWork(tracks, {
      workId: entry.workId,
      workTitle: entry.title,
      startIndex: 0,
      action,
      autoPlay: action === "replace",
      context: {
        provider: "local",
        originId: entry.workId,
        originType: "work",
        originName: entry.composerName ? `${entry.composerName} · ${entry.title}` : entry.title,
      },
    });
    if (action === "play-next") toast.success(t("classical.workAddedToNext"));
    else if (action === "append") toast.success(t("classical.workAddedToQueue"));
  } finally {
    playingWorkKey.value = null;
  }
};

const openRenameDialog = (): void => {
  if (!detail.value) return;
  renameTitle.value = detail.value.boxSet.title;
  renameOpen.value = true;
};

const buildOverrideTarget = () => {
  const current = detail.value;
  if (!current) return null;
  return {
    rootDir: current.boxSet.rootDir || undefined,
    albumIds: current.discs.map((disc) => disc.albumId),
  };
};

const submitRename = async (): Promise<void> => {
  const title = renameTitle.value.trim();
  const target = buildOverrideTarget();
  if (!title || !target || overrideSubmitting.value) return;
  overrideSubmitting.value = true;
  try {
    const res = await libraryStore.setBoxSetOverride({
      ...target,
      action: "rename",
      title,
    });
    if (!res.success) {
      toast.error(res.error ?? t("classical.boxSets.overrideFailed"));
      return;
    }
    renameOpen.value = false;
    toast.success(t("classical.boxSets.renameSuccess"));
    await loadDetail();
  } finally {
    overrideSubmitting.value = false;
  }
};

const submitDissolve = async (): Promise<void> => {
  const target = buildOverrideTarget();
  if (!target || overrideSubmitting.value) return;
  overrideSubmitting.value = true;
  try {
    const res = await libraryStore.setBoxSetOverride({
      ...target,
      action: "exclude",
    });
    if (!res.success) {
      toast.error(res.error ?? t("classical.boxSets.overrideFailed"));
      return;
    }
    dissolveOpen.value = false;
    toast.success(t("classical.boxSets.dissolveSuccess"));
    void router.replace({ name: "box-sets" });
  } finally {
    overrideSubmitting.value = false;
  }
};
</script>

<template>
  <div class="flex h-full flex-col">
    <DefineDiscCard v-slot="{ disc }">
      <article
        :key="disc.albumId"
        role="button"
        tabindex="0"
        data-testid="boxset-disc-card"
        class="group flex cursor-pointer flex-col overflow-hidden rounded-2xl border border-solid border-primary/12 bg-surface-panel transition-all hover:border-primary/35 hover:bg-primary/5"
        @click="openDiscAlbum(disc)"
        @keydown.enter="openDiscAlbum(disc)"
      >
        <div class="relative aspect-square w-full overflow-hidden bg-on-surface/6">
          <SImg
            v-if="disc.cover"
            :src="disc.cover"
            :alt="disc.title"
            class="size-full transition-transform duration-300 group-hover:scale-103"
          />
          <div
            v-else
            class="flex size-full items-center justify-center text-on-surface-variant/30"
          >
            <IconDisc3 class="size-12" />
          </div>
          <span
            class="absolute top-2 left-2 rounded-full bg-black/72 px-2 py-0.5 text-[11px] font-semibold tabular-nums text-white backdrop-blur-md"
          >
            {{ disc.discLabel || `CD ${disc.discOrder}` }}
          </span>
        </div>
        <div class="flex flex-1 flex-col gap-1 p-3">
          <h2
            class="line-clamp-2 break-words text-sm font-semibold leading-snug text-on-surface group-hover:text-primary"
            :title="disc.title"
          >
            {{ disc.title }}
          </h2>
          <div
            v-if="disc.composerSummary"
            class="truncate text-xs text-on-surface-variant/75"
          >
            {{ disc.composerSummary }}
          </div>
          <div class="mt-auto flex flex-wrap items-center gap-x-1.5 gap-y-0.5 pt-1 text-[11px] text-on-surface-variant/60 tabular-nums">
            <span v-if="disc.workCount > 0">
              {{ t("classical.composers.worksCount", { count: disc.workCount }) }}
            </span>
            <span v-if="disc.workCount > 0">·</span>
            <span>{{ t("common.totalSongs", { count: disc.trackCount }) }}</span>
            <template v-if="disc.durationMs > 0">
              <span>·</span>
              <span>{{ formatTime(disc.durationMs) }}</span>
            </template>
          </div>
          <div v-if="disc.formats.length" class="flex flex-wrap gap-1 pt-1">
            <STag
              v-for="fmt in disc.formats.slice(0, 2)"
              :key="fmt"
              type="default"
              size="small"
              round
            >
              {{ fmt }}
            </STag>
          </div>
        </div>
      </article>
    </DefineDiscCard>
    <template v-if="detail">
      <div
        class="h-full overflow-y-auto px-5 pt-3"
        :class="isFloatingBar ? 'pb-28' : 'pb-10'"
      >
        <div class="mx-auto flex max-w-[1360px] flex-col gap-5">
          <header
            class="flex flex-col gap-5 border-0 border-b border-solid border-on-surface/10 pb-5 sm:flex-row"
          >
            <div
              class="flex size-36 sm:size-48 shrink-0 items-center justify-center overflow-hidden rounded-2xl bg-on-surface/6"
            >
              <SImg
                v-if="detail.boxSet.cover"
                :src="detail.boxSet.cover"
                :alt="detail.boxSet.title"
                class="size-full"
              />
              <IconPackage v-else class="size-16 text-on-surface-variant/30" />
            </div>

            <div class="flex min-w-0 flex-1 flex-col gap-2.5">
              <div class="flex flex-wrap items-center gap-1.5">
                <STag type="primary" size="small" round>
                  {{ t("classical.boxSets.discsBadge", { count: detail.boxSet.discCount }) }}
                </STag>
                <STag type="default" size="small" round>
                  {{ sourceLabel(detail.boxSet.source) }}
                </STag>
                <STag
                  v-for="fmt in detail.boxSet.formats"
                  :key="fmt"
                  type="default"
                  size="small"
                  round
                >
                  {{ fmt }}
                </STag>
              </div>

              <h1
                class="line-clamp-2 break-words text-2xl sm:text-3xl font-bold leading-snug text-on-surface"
                :title="detail.boxSet.title"
              >
                {{ detail.boxSet.title }}
              </h1>

              <p
                v-if="detail.boxSet.composerSummary"
                class="text-sm sm:text-base text-on-surface-variant/80"
              >
                {{ detail.boxSet.composerSummary }}
              </p>

              <div
                class="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs sm:text-sm text-on-surface-variant/65"
              >
                <span>
                  {{ t("classical.boxSets.albumsCount", { count: detail.boxSet.albumCount }) }}
                </span>
                <span>·</span>
                <span class="tabular-nums">
                  {{ t("common.totalSongs", { count: detail.boxSet.trackCount }) }}
                </span>
                <template v-if="detail.boxSet.totalDurationMs > 0">
                  <span>·</span>
                  <span class="tabular-nums">{{ formatTime(detail.boxSet.totalDurationMs) }}</span>
                </template>
                <template v-if="detail.boxSet.yearRange">
                  <span>·</span>
                  <span class="tabular-nums">{{ detail.boxSet.yearRange }}</span>
                </template>
                <template v-if="detail.boxSet.label">
                  <span>·</span>
                  <span>{{ detail.boxSet.label }}</span>
                </template>
                <template v-if="detail.boxSet.catalogNumber">
                  <span>·</span>
                  <span>{{ detail.boxSet.catalogNumber }}</span>
                </template>
              </div>

              <div class="mt-auto flex flex-wrap items-center gap-2 pt-2">
                <SButton
                  v-if="detail.materials.length > 0"
                  type="primary"
                  variant="secondary"
                  round
                  @click="materialViewerOpen = true"
                >
                  <template #icon><IconBookOpen /></template>
                  <span>{{ t("classical.bookletsAndMaterials") }}</span>
                  <span
                    class="ml-0.5 inline-flex h-4.5 min-w-4.5 items-center justify-center rounded-full bg-primary/18 px-1 text-[11px] font-semibold tabular-nums text-primary"
                  >
                    {{ materialBadgeCount }}
                  </span>
                </SButton>
                <SButton variant="secondary" round @click="openRenameDialog">
                  <template #icon><IconPencil class="size-3.5" /></template>
                  {{ t("classical.boxSets.renameAction") }}
                </SButton>
                <SButton variant="secondary" round @click="dissolveOpen = true">
                  <template #icon><IconUngroup class="size-3.5" /></template>
                  {{ t("classical.boxSets.dissolveAction") }}
                </SButton>
              </div>
            </div>
          </header>

          <div class="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
            <STabs
              :model-value="activeTab"
              :tabs="tabs"
              type="bar"
              size="large"
              @update:model-value="onTabChange"
            />
            <SInput
              v-model="searchQuery"
              :placeholder="t('classical.boxSets.crossDiscSearch')"
              clearable
              round
              class="w-full sm:w-72 lg:w-88"
              data-search-input
            >
              <template #prefix>
                <IconSearch class="size-4 shrink-0 text-on-surface-variant/45" />
              </template>
            </SInput>
          </div>

          <div
            v-if="hasSections"
            data-testid="boxset-section-pills"
            class="flex flex-wrap items-center gap-1.5"
          >
            <button
              type="button"
              data-testid="boxset-section-pill-all"
              class="inline-flex items-center gap-1.5 rounded-full border border-solid px-3 py-1 text-xs font-medium transition-colors cursor-pointer"
              :class="
                selectedSection === 'all'
                  ? 'border-primary/40 bg-primary/14 text-primary'
                  : 'border-on-surface/12 bg-on-surface/4 text-on-surface-variant hover:border-on-surface/25 hover:text-on-surface'
              "
              @click="selectedSection = 'all'"
            >
              <span>{{ t("classical.boxSets.allSections") }}</span>
              <span class="tabular-nums opacity-70">{{ detail.discs.length }}</span>
            </button>
            <button
              v-for="sec in allSections"
              :key="sec.key"
              type="button"
              :data-testid="`boxset-section-pill-${sec.key}`"
              class="inline-flex items-center gap-1.5 rounded-full border border-solid px-3 py-1 text-xs font-medium transition-colors cursor-pointer"
              :class="
                selectedSection === sec.key
                  ? 'border-primary/40 bg-primary/14 text-primary'
                  : 'border-on-surface/12 bg-on-surface/4 text-on-surface-variant hover:border-on-surface/25 hover:text-on-surface'
              "
              @click="selectedSection = sec.key"
            >
              <span class="max-w-52 truncate">{{ sec.title }}</span>
              <span class="tabular-nums opacity-70">{{ sec.discs.length }}</span>
            </button>
          </div>

          <template v-if="activeTab === 'jackets'">
            <div
              v-if="hasSections && selectedSection === 'all' && visibleSectionGroups.length > 0"
              class="flex flex-col gap-6"
            >
              <section
                v-for="sec in visibleSectionGroups"
                :key="sec.key"
                :data-testid="`boxset-section-group-${sec.key}`"
                class="flex flex-col gap-3"
              >
                <button
                  type="button"
                  :data-testid="`boxset-section-toggle-${sec.key}`"
                  class="flex items-center justify-between gap-3 rounded-xl border border-solid border-on-surface/10 bg-on-surface/3 px-4 py-2.5 text-left transition-colors hover:border-primary/25 hover:bg-primary/6 cursor-pointer"
                  @click="toggleSectionCollapse(sec.key)"
                >
                  <div class="flex min-w-0 flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
                    <span class="text-sm sm:text-base font-bold text-on-surface">
                      {{ sec.title }}
                    </span>
                    <span class="text-xs tabular-nums text-on-surface-variant/70">
                      {{ t("classical.boxSets.discRange", { min: sec.minDisc, max: sec.maxDisc }) }}
                      · {{ t("classical.boxSets.discsBadge", { count: sec.discs.length }) }}
                      <template v-if="sec.totalDurationMs > 0">
                        · {{ formatTime(sec.totalDurationMs) }}
                      </template>
                    </span>
                  </div>
                  <IconChevronDown
                    class="size-4 shrink-0 text-on-surface-variant/65 transition-transform duration-200"
                    :class="collapsedSections.has(sec.key) ? '-rotate-90' : ''"
                  />
                </button>
                <div
                  v-if="!collapsedSections.has(sec.key)"
                  class="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5"
                >
                  <DiscCard v-for="disc in sec.discs" :key="disc.albumId" :disc="disc" />
                </div>
              </section>
            </div>
            <div
              v-else-if="filteredDiscs.length > 0"
              class="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5"
            >
              <DiscCard v-for="disc in filteredDiscs" :key="disc.albumId" :disc="disc" />
            </div>
            <div
              v-else
              class="flex h-48 items-center justify-center text-sm text-on-surface-variant/55"
            >
              {{ t("classical.boxSets.noCrossDiscMatch") }}
            </div>
          </template>

          <template v-else>
            <div v-if="filteredWorks.length > 0" class="flex flex-col gap-2">
              <article
                v-for="entry in filteredWorks"
                :key="`${entry.albumId}:${entry.workId}:${entry.discOrder}`"
                class="flex flex-col gap-3 rounded-2xl border border-solid border-primary/12 bg-surface-panel px-4 py-3 transition-colors hover:border-primary/30 sm:flex-row sm:items-center"
              >
                <div class="min-w-0 flex-1">
                  <div class="flex flex-wrap items-center gap-1.5">
                    <STag type="primary" size="small" round>
                      {{ entry.discLabel || `CD ${entry.discOrder}` }}
                    </STag>
                    <STag
                      v-if="hasSections && selectedSection === 'all' && entry.sectionTitle"
                      type="default"
                      size="small"
                      round
                    >
                      {{ entry.sectionTitle }}
                    </STag>
                    <button
                      v-if="entry.composerName"
                      type="button"
                      class="text-xs font-semibold text-primary hover:underline"
                      :disabled="!entry.composerId"
                      @click="openComposerDetail(entry.composerId)"
                    >
                      {{ entry.composerName }}
                    </button>
                    <STag v-if="entry.catalogNumber" type="default" size="small" round>
                      {{ entry.catalogNumber }}
                    </STag>
                    <span class="text-xs tabular-nums text-on-surface-variant/60">
                      {{ t("classical.movementsCount", { count: entry.trackCount }) }}
                      <template v-if="entry.durationMs > 0">
                        · {{ formatTime(entry.durationMs) }}
                      </template>
                    </span>
                  </div>
                  <button
                    type="button"
                    class="mt-1 max-w-full text-left text-sm sm:text-base font-semibold leading-snug text-on-surface transition-colors hover:text-primary line-clamp-2 break-words"
                    @click="openWorkDetail(entry.workId)"
                  >
                    {{ entry.title }}
                  </button>
                  <button
                    type="button"
                    class="mt-0.5 inline-flex max-w-full items-center gap-1 text-left text-xs text-on-surface-variant/65 transition-colors hover:text-primary"
                    @click="navigateToAlbum(entry.albumTitle, { source: 'local', albumId: entry.albumId })"
                  >
                    <IconDisc3 class="size-3.5 shrink-0" />
                    <span class="truncate">{{ entry.albumTitle }}</span>
                  </button>
                </div>

                <div class="flex shrink-0 items-center gap-1">
                  <SButton
                    type="primary"
                    variant="secondary"
                    size="small"
                    round
                    :loading="playingWorkKey === `${entry.albumId}:${entry.workId}:replace`"
                    @click="playWorkEntry(entry, 'replace')"
                  >
                    <template #icon><IconPlay class="size-3.5" /></template>
                    {{ t("classical.playWork") }}
                  </SButton>
                  <SButton
                    variant="ghost"
                    size="small"
                    circle
                    :title="t('classical.playWorkNext')"
                    @click="playWorkEntry(entry, 'play-next')"
                  >
                    <template #icon><IconListEnd class="size-4" /></template>
                  </SButton>
                  <SButton
                    variant="ghost"
                    size="small"
                    circle
                    :title="t('classical.queueWork')"
                    @click="playWorkEntry(entry, 'append')"
                  >
                    <template #icon><IconListMusic class="size-4" /></template>
                  </SButton>
                </div>
              </article>
            </div>
            <div
              v-else
              class="flex h-48 items-center justify-center text-sm text-on-surface-variant/55"
            >
              {{ t("classical.boxSets.noCrossDiscMatch") }}
            </div>
          </template>
        </div>
      </div>

      <MaterialViewerDialog
        v-model:open="materialViewerOpen"
        :materials="detail.materials"
        :title="detail.boxSet.title"
        :root-dir="detail.boxSet.rootDir"
      />

      <SDialog
        v-model:open="renameOpen"
        :title="t('classical.boxSets.renameAction')"
        width="min(440px, calc(100vw - 32px))"
      >
        <SInput
          v-model="renameTitle"
          :placeholder="t('classical.boxSets.renamePlaceholder')"
          clearable
          @keydown.enter="submitRename"
        />
        <template #footer="{ close }">
          <SButton variant="secondary" :disabled="overrideSubmitting" @click="close">
            {{ t("common.cancel") }}
          </SButton>
          <SButton
            type="primary"
            :disabled="!renameTitle.trim()"
            :loading="overrideSubmitting"
            @click="submitRename"
          >
            {{ t("common.confirm") }}
          </SButton>
        </template>
      </SDialog>

      <SDialog
        v-model:open="dissolveOpen"
        :title="t('classical.boxSets.dissolveAction')"
        width="min(460px, calc(100vw - 32px))"
      >
        <p class="text-sm leading-relaxed text-on-surface-variant">
          {{ t("classical.boxSets.dissolveConfirm") }}
        </p>
        <template #footer="{ close }">
          <SButton variant="secondary" :disabled="overrideSubmitting" @click="close">
            {{ t("common.cancel") }}
          </SButton>
          <SButton type="primary" :loading="overrideSubmitting" @click="submitDissolve">
            {{ t("common.confirm") }}
          </SButton>
        </template>
      </SDialog>
    </template>

    <div v-else-if="loading" class="flex flex-1 items-center justify-center">
      <div class="text-center text-on-surface-variant/60">
        <SLoading class="mx-auto mb-3 block text-3xl text-primary/70" />
        <div class="text-sm">{{ t("common.loading") }}</div>
      </div>
    </div>

    <div v-else-if="error" class="flex flex-1 items-center justify-center px-6">
      <div class="text-center text-on-surface-variant/70">
        <IconTriangleAlert class="mx-auto mb-3 size-12 opacity-40" />
        <div class="mb-3 text-sm">{{ t("classical.boxSets.notFound") }}</div>
        <SButton variant="secondary" @click="loadDetail">
          <template #icon><IconRefreshCw /></template>
          {{ t("common.retry") }}
        </SButton>
      </div>
    </div>

    <div v-else class="flex flex-1 items-center justify-center text-sm text-on-surface-variant/50">
      <IconLayers class="mr-2 size-5 opacity-40" />
      {{ t("classical.boxSets.notFound") }}
    </div>
  </div>
</template>
