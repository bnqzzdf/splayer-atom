<script setup lang="ts">
import type { WorkDetail, WorkRecordingItem } from "@shared/types/library";
import type { Track } from "@shared/types/player";
import type { SSelectOption } from "@/components/ui/SSelect.vue";
import { useLibraryStore } from "@/stores/library";
import { useMediaStore } from "@/stores/media";
import { usePlaylistStore } from "@/stores/playlist";
import { useFloatingPlayerBar } from "@/composables/useFloatingPlayerBar";
import { toast } from "@/composables/useToast";
import { navigateToAlbum } from "@/utils/navigate";
import { formatTime } from "@/utils/time";
import * as player from "@/core/player";
import IconArrowDown from "~icons/lucide/arrow-down";
import IconArrowUp from "~icons/lucide/arrow-up";
import IconArrowUpDown from "~icons/lucide/arrow-up-down";
import IconChevronDown from "~icons/lucide/chevron-down";
import IconDisc3 from "~icons/lucide/disc-3";
import IconFeather from "~icons/lucide/feather";
import IconLayers from "~icons/lucide/layers";
import IconListEnd from "~icons/lucide/list-end";
import IconListMusic from "~icons/lucide/list-music";
import IconListPlus from "~icons/lucide/list-plus";
import IconPlay from "~icons/lucide/play";
import IconPlus from "~icons/lucide/plus";
import IconRefreshCw from "~icons/lucide/refresh-cw";
import IconTriangleAlert from "~icons/lucide/triangle-alert";
import IconFavorite from "~icons/material-symbols/favorite-rounded";
import IconFavoriteOutline from "~icons/material-symbols/favorite-outline-rounded";

type RecordingSort = "year" | "conductor" | "format" | "duration";
type SortOrder = "asc" | "desc";

const { t } = useI18n();
const route = useRoute();
const router = useRouter();
const libraryStore = useLibraryStore();
const media = useMediaStore();
const playlistStore = usePlaylistStore();
const { isFloatingBar } = useFloatingPlayerBar();

const workId = computed(() => decodeURIComponent(String(route.params.id ?? "")));
const detail = shallowRef<WorkDetail | null>(null);
const loading = ref(false);
const error = ref("");
const sortMode = ref<RecordingSort>("year");
const sortOrder = ref<SortOrder>("asc");
const conductorFilter = ref("");
const formatFilter = ref("");
const expandedIds = ref<Set<string>>(new Set());
const excerptsExpanded = ref(false);
let loadSeq = 0;

const sortOptions = computed<SSelectOption[]>(() => [
  { value: "year", label: t("classical.works.sortYear") },
  { value: "conductor", label: t("classical.works.sortConductor") },
  { value: "format", label: t("classical.works.sortFormat") },
  { value: "duration", label: t("classical.works.sortDuration") },
]);

watch(sortMode, (value) => {
  sortOrder.value = value === "format" ? "desc" : "asc";
});

const loadDetail = async (): Promise<void> => {
  const id = workId.value;
  if (!id) return;
  const seq = ++loadSeq;
  loading.value = true;
  error.value = "";
  const result = await libraryStore.getWorkDetail(id);
  if (seq !== loadSeq) return;
  loading.value = false;
  if (!result.success || !result.data) {
    detail.value = null;
    error.value = result.error ?? "NOT_FOUND";
    return;
  }
  detail.value = result.data;
  expandedIds.value =
    result.data.recordings.length === 1 ? new Set([result.data.recordings[0]!.id]) : new Set();
};

watch(
  workId,
  () => {
    conductorFilter.value = "";
    formatFilter.value = "";
    excerptsExpanded.value = false;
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

const conductorOptions = computed<SSelectOption[]>(() => {
  const names = new Set<string>();
  for (const rec of detail.value?.recordings ?? []) {
    for (const c of rec.conductors) names.add(c);
  }
  if (names.size <= 1) return [];
  return [
    { value: "", label: t("classical.works.filterConductors") },
    ...[...names].sort((a, b) => a.localeCompare(b)).map((name) => ({ value: name, label: name })),
  ];
});

const formatOptions = computed<SSelectOption[]>(() => {
  const formats = new Set<string>();
  for (const rec of detail.value?.recordings ?? []) {
    if (rec.formatBadge) formats.add(rec.formatBadge);
    for (const fmt of rec.formats) formats.add(fmt);
  }
  if (formats.size <= 1) return [];
  return [
    { value: "", label: t("classical.works.filterFormats") },
    ...[...formats].sort((a, b) => a.localeCompare(b)).map((fmt) => ({ value: fmt, label: fmt })),
  ];
});

const formatRank = (rec: WorkRecordingItem): number => {
  const text = `${rec.formatBadge ?? ""} ${rec.formats.join(" ")}`.toUpperCase();
  if (text.includes("DSD512")) return 100;
  if (text.includes("DSD256")) return 95;
  if (text.includes("DSD128")) return 90;
  if (text.includes("DSD") || text.includes("SACD")) return 85;
  if (text.includes("HI-RES") || text.includes("24/") || text.includes("32/") || text.includes("192") || text.includes("96")) {
    return 70;
  }
  if (text.includes("FLAC") || text.includes("ALAC") || text.includes("WAV") || text.includes("LOSSLESS") || text.includes("CD")) {
    return 50;
  }
  return 20;
};

const visibleRecordings = computed<WorkRecordingItem[]>(() => {
  const list = (detail.value?.recordings ?? []).filter((rec) => {
    if (conductorFilter.value && !rec.conductors.includes(conductorFilter.value)) return false;
    if (
      formatFilter.value &&
      rec.formatBadge !== formatFilter.value &&
      !rec.formats.includes(formatFilter.value)
    ) {
      return false;
    }
    return true;
  });

  const dir = sortOrder.value === "asc" ? 1 : -1;
  return [...list].sort((a, b) => {
    let diff = 0;
    switch (sortMode.value) {
      case "year": {
        if (a.year == null && b.year == null) diff = 0;
        else if (a.year == null) diff = 1;
        else if (b.year == null) diff = -1;
        else diff = (a.year - b.year) * dir;
        break;
      }
      case "conductor":
        diff = (a.conductors[0] ?? "").localeCompare(b.conductors[0] ?? "") * dir;
        break;
      case "format":
        diff = (formatRank(a) - formatRank(b)) * dir;
        break;
      case "duration":
        diff = (a.durationMs - b.durationMs) * dir;
        break;
    }
    return diff || a.albumName.localeCompare(b.albumName);
  });
});

const excerptRecordingIds = computed<Set<string>>(() => {
  const recs = detail.value?.recordings ?? [];
  if (recs.length < 2) return new Set();
  const maxTrackCount = Math.max(...recs.map((r) => r.trackCount));
  if (maxTrackCount < 2) return new Set();

  const maxDuration = Math.max(...recs.map((r) => r.durationMs));
  const fullLengthCandidates = recs.filter(
    (r) => r.trackCount >= 2 && (maxDuration <= 0 || r.durationMs >= maxDuration * 0.5),
  );
  if (fullLengthCandidates.length === 0) return new Set();

  const freq = new Map<number, number>();
  for (const r of fullLengthCandidates) {
    freq.set(r.trackCount, (freq.get(r.trackCount) ?? 0) + 1);
  }
  let modeTrackCount = fullLengthCandidates[0]!.trackCount;
  let bestCount = -1;
  for (const [tc, count] of freq) {
    if (count > bestCount || (count === bestCount && tc > modeTrackCount)) {
      modeTrackCount = tc;
      bestCount = count;
    }
  }
  const minFullTracks = Math.min(...fullLengthCandidates.map((r) => r.trackCount));
  const refTracks = fullLengthCandidates.length >= 3 ? modeTrackCount : minFullTracks;

  const refSet = fullLengthCandidates.filter((r) => r.trackCount >= refTracks);
  const durations = (refSet.length > 0 ? refSet : fullLengthCandidates)
    .map((r) => r.durationMs)
    .filter((d) => d > 0)
    .sort((a, b) => a - b);
  const refDuration = durations.length > 0 ? durations[Math.floor(durations.length / 2)]! : 0;

  const excerpts = new Set<string>();
  for (const r of recs) {
    if (
      r.trackCount < refTracks &&
      (r.trackCount === 1 || (refDuration > 0 && r.durationMs > 0 && r.durationMs < refDuration * 0.78))
    ) {
      excerpts.add(r.id);
    }
  }
  if (excerpts.size === recs.length) return new Set();
  return excerpts;
});

const totalExcerptCount = computed(() => excerptRecordingIds.value.size);
const totalCompleteCount = computed(() =>
  Math.max(0, (detail.value?.recordings.length ?? 0) - excerptRecordingIds.value.size),
);

const completeRecordings = computed(() =>
  visibleRecordings.value.filter((rec) => !excerptRecordingIds.value.has(rec.id)),
);
const excerptRecordings = computed(() =>
  visibleRecordings.value.filter((rec) => excerptRecordingIds.value.has(rec.id)),
);

const recordingDisplayGroups = computed(() => {
  const groups: Array<{ kind: "complete" | "excerpt"; recordings: WorkRecordingItem[] }> = [];
  if (completeRecordings.value.length > 0) {
    groups.push({ kind: "complete", recordings: completeRecordings.value });
  }
  if (excerptRecordings.value.length > 0) {
    groups.push({ kind: "excerpt", recordings: excerptRecordings.value });
  }
  return groups;
});

const toggleExpanded = (id: string): void => {
  const next = new Set(expandedIds.value);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  expandedIds.value = next;
};

const openComposer = (): void => {
  const id = detail.value?.work.composerId;
  if (id) void router.push({ name: "composer-detail", params: { id } });
};

const openRecordingAlbum = (rec: WorkRecordingItem): void => {
  navigateToAlbum(rec.albumName, { source: "local", albumId: rec.albumId });
};

const playRecording = async (
  rec: WorkRecordingItem,
  action: "replace" | "play-next" | "append",
  startIndex = 0,
): Promise<void> => {
  if (!rec.tracks.length || !detail.value) return;
  const work = detail.value.work;
  await player.playWork(rec.tracks, {
    workId: work.id,
    workTitle: work.title,
    startIndex,
    action,
    autoPlay: action === "replace",
    context: {
      provider: "local",
      originId: work.id,
      originType: "recording",
      originName: work.composerName ? `${work.composerName} · ${work.title}` : work.title,
    },
  });
  if (action === "play-next") toast.success(t("classical.workAddedToNext"));
  else if (action === "append") toast.success(t("classical.workAddedToQueue"));
};

const movementLabel = (track: Track, index: number): string =>
  track.movementTitle?.trim() || track.title || `#${index + 1}`;

const formatRecordingDate = (rec: WorkRecordingItem): string => {
  const raw = rec.recordingDate?.trim();
  if (raw) {
    const cleaned = raw.replace(/[T\s]00:00:00(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?$/, "").trim();
    if (cleaned) return cleaned;
  }
  return rec.year ? String(rec.year) : "";
};

const recordingDiscLabel = (rec: WorkRecordingItem): string => {
  const discs = rec.tracks
    .map((track) => track.disc ?? rec.disc ?? 1)
    .filter((disc) => Number.isFinite(disc) && disc > 0);
  if (discs.length > 0) {
    const minDisc = Math.min(...discs);
    const maxDisc = Math.max(...discs);
    if (minDisc !== maxDisc) {
      return t("classical.works.discRange", { from: minDisc, to: maxDisc });
    }
  }
  if (rec.disc > 1 || rec.discSubtitle) {
    const base = t("songList.disc", { number: rec.disc });
    return rec.discSubtitle ? `${base} (${rec.discSubtitle})` : base;
  }
  return "";
};

const favoriteBusyKey = ref<string | null>(null);
const isWorkFavorite = computed(() =>
  detail.value ? libraryStore.isFavorite("work", detail.value.work.id) : false,
);

const toggleWorkFavorite = async (): Promise<void> => {
  if (!detail.value || favoriteBusyKey.value) return;
  favoriteBusyKey.value = `work:${detail.value.work.id}`;
  try {
    const liked = await libraryStore.toggleFavorite("work", detail.value.work.id);
    toast.success(t(liked ? "classical.favorites.added" : "classical.favorites.removed"));
  } catch (err) {
    toast.error(err instanceof Error && err.message ? err.message : t("liked.toast.failed"));
  } finally {
    favoriteBusyKey.value = null;
  }
};

const toggleRecordingFavorite = async (rec: WorkRecordingItem): Promise<void> => {
  if (favoriteBusyKey.value) return;
  favoriteBusyKey.value = `recording:${rec.id}`;
  try {
    const liked = await libraryStore.toggleFavorite("recording", rec.id);
    toast.success(t(liked ? "classical.favorites.added" : "classical.favorites.removed"));
  } catch (err) {
    toast.error(err instanceof Error && err.message ? err.message : t("liked.toast.failed"));
  } finally {
    favoriteBusyKey.value = null;
  }
};

const workPlaylistOpen = ref(false);
const targetRecording = shallowRef<WorkRecordingItem | null>(null);
const addingToPlaylistId = ref<string | null>(null);
const newPlaylistTitle = ref("");
const creatingPlaylist = ref(false);

const openAddWorkToPlaylist = async (rec: WorkRecordingItem): Promise<void> => {
  if (!rec.tracks.length) return;
  targetRecording.value = rec;
  workPlaylistOpen.value = true;
  if (!playlistStore.initialized) {
    await playlistStore.load();
  }
};

const addRecordingToPlaylist = async (playlistId: string): Promise<void> => {
  const rec = targetRecording.value;
  if (!rec || !rec.tracks.length || addingToPlaylistId.value) return;
  addingToPlaylistId.value = playlistId;
  try {
    await playlistStore.addWorkToPlaylist(
      playlistId,
      rec.tracks.map((track) => track.id),
      { groupId: rec.id, position: "append" },
    );
    toast.success(t("classical.playlist.workAdded"));
    workPlaylistOpen.value = false;
  } catch (err) {
    toast.error(err instanceof Error && err.message ? err.message : t("liked.toast.failed"));
  } finally {
    addingToPlaylistId.value = null;
  }
};

const createAndAddRecordingToPlaylist = async (): Promise<void> => {
  const title = newPlaylistTitle.value.trim();
  if (!title || creatingPlaylist.value) return;
  creatingPlaylist.value = true;
  try {
    const created = await playlistStore.create(title);
    newPlaylistTitle.value = "";
    await addRecordingToPlaylist(created.id);
  } catch (err) {
    toast.error(err instanceof Error && err.message ? err.message : t("liked.toast.failed"));
  } finally {
    creatingPlaylist.value = false;
  }
};

onMounted(() => {
  void libraryStore.loadFavorites();
});
</script>

<template>
  <div class="flex h-full flex-col">
    <template v-if="detail">
      <div
        class="h-full overflow-y-auto px-5 pt-3"
        :class="isFloatingBar ? 'pb-28' : 'pb-10'"
      >
        <div class="mx-auto flex max-w-[1200px] flex-col gap-5">
          <header class="flex flex-col gap-3 border-0 border-b border-solid border-on-surface/10 pb-4">
            <div class="flex flex-wrap items-center gap-2">
              <button
                v-if="detail.work.composerName"
                type="button"
                class="inline-flex items-center gap-1.5 rounded-full bg-primary/10 px-3 py-1 text-sm font-semibold text-primary transition-colors hover:bg-primary/16"
                :disabled="!detail.work.composerId"
                @click="openComposer"
              >
                <IconFeather class="size-3.5" />
                <span>{{ detail.work.composerName }}</span>
              </button>
              <STag v-if="detail.work.catalogNumber" type="primary" size="small" round>
                {{ detail.work.catalogNumber }}
              </STag>
              <STag v-if="detail.work.period" type="default" size="small" round>
                {{ detail.work.period }}
              </STag>
              <STag v-if="detail.work.formGenre" type="default" size="small" round>
                {{ detail.work.formGenre }}
              </STag>
            </div>

            <div class="flex flex-wrap items-start justify-between gap-3">
              <h1 class="line-clamp-2 break-words text-2xl sm:text-3xl font-bold leading-snug text-on-surface">
                {{ detail.work.title }}
              </h1>
              <SButton
                :type="isWorkFavorite ? 'primary' : 'default'"
                variant="secondary"
                size="small"
                round
                :loading="favoriteBusyKey === `work:${detail.work.id}`"
                @click="toggleWorkFavorite"
              >
                <template #icon>
                  <IconFavorite v-if="isWorkFavorite" />
                  <IconFavoriteOutline v-else />
                </template>
                {{
                  t(
                    isWorkFavorite
                      ? "classical.favorites.unfavorite"
                      : "classical.favorites.favorite",
                  )
                }}
              </SButton>
            </div>

            <div class="flex flex-wrap items-center justify-between gap-3">
              <div class="flex flex-wrap items-center gap-2 text-sm text-on-surface-variant/70">
                <span class="font-medium text-on-surface">
                  {{ t("classical.works.compareTitle") }}
                </span>
                <span>·</span>
                <span>
                  {{
                    totalExcerptCount > 0 && totalCompleteCount > 0
                      ? t("classical.works.completeAndExcerptsSummary", {
                          complete: totalCompleteCount,
                          excerpts: totalExcerptCount,
                        })
                      : t("classical.works.recordingsBadge", { count: detail.recordings.length })
                  }}
                </span>
              </div>

              <div class="flex flex-wrap items-center gap-2 text-sm text-on-surface-variant/70">
                <div v-if="conductorOptions.length > 0" class="w-40 shrink-0">
                  <SSelect v-model="conductorFilter" :options="conductorOptions" />
                </div>
                <div v-if="formatOptions.length > 0" class="w-36 shrink-0">
                  <SSelect v-model="formatFilter" :options="formatOptions" />
                </div>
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
          </header>

          <div class="flex flex-col gap-3">
            <template v-for="group in recordingDisplayGroups" :key="group.kind">
              <button
                v-if="group.kind === 'excerpt' && completeRecordings.length > 0"
                type="button"
                class="mt-2 flex items-center justify-between rounded-xl border border-dashed border-on-surface/15 bg-on-surface/[0.025] px-4 py-2.5 text-sm font-medium text-on-surface-variant transition-colors hover:border-primary/30 hover:text-on-surface"
                @click="excerptsExpanded = !excerptsExpanded"
              >
                <span>
                  {{ t("classical.works.excerptsSection", { count: group.recordings.length }) }}
                </span>
                <IconChevronDown
                  class="size-4 transition-transform duration-200"
                  :class="excerptsExpanded ? 'rotate-180' : ''"
                />
              </button>

              <template
                v-if="
                  group.kind === 'complete' ||
                  completeRecordings.length === 0 ||
                  excerptsExpanded
                "
              >
                <article
                  v-for="rec in group.recordings"
                  :key="rec.id"
                  class="rounded-2xl border border-solid border-primary/14 bg-surface-panel p-4 transition-colors hover:border-primary/30"
                >
                  <div class="flex flex-col gap-4 sm:flex-row sm:items-start">
                    <button
                      type="button"
                      class="relative size-20 sm:size-24 shrink-0 overflow-hidden rounded-xl bg-on-surface/6"
                      :title="t('classical.works.openAlbum')"
                      @click="openRecordingAlbum(rec)"
                    >
                      <SImg v-if="rec.cover" :src="rec.cover" :alt="rec.albumName" class="size-full" />
                      <div
                        v-else
                        class="flex size-full items-center justify-center text-on-surface-variant/35"
                      >
                        <IconDisc3 class="size-8" />
                      </div>
                    </button>

                    <div class="min-w-0 flex-1">
                      <div class="flex flex-wrap items-center gap-1.5">
                        <STag v-if="rec.formatBadge" type="primary" size="small" round>
                          {{ rec.formatBadge }}
                        </STag>
                        <STag
                          v-for="fmt in rec.formats.filter((f) => f !== rec.formatBadge).slice(0, 2)"
                          :key="fmt"
                          type="default"
                          size="small"
                          round
                        >
                          {{ fmt }}
                        </STag>
                        <STag v-if="group.kind === 'excerpt'" type="default" size="small" round>
                          {{ t("classical.works.excerptTag") }}
                        </STag>
                        <STag v-if="rec.isBoxSet" type="default" size="small" round>
                          {{ t("classical.works.boxSetTag") }}
                        </STag>
                        <span
                          v-if="formatRecordingDate(rec)"
                          class="text-xs font-medium tabular-nums text-on-surface-variant/75"
                        >
                          {{ formatRecordingDate(rec) }}
                        </span>
                        <span v-if="rec.label" class="text-xs text-on-surface-variant/70">
                          · {{ rec.label }}
                        </span>
                        <span
                          v-if="rec.durationMs > 0"
                          class="text-xs font-semibold tabular-nums text-on-surface"
                        >
                          · {{ formatTime(rec.durationMs) }}
                        </span>
                        <span class="text-xs text-on-surface-variant/70">
                          · {{ t("classical.works.trackCount", { count: rec.trackCount }) }}
                        </span>
                      </div>

                  <div class="mt-2 flex flex-col gap-1 text-sm">
                    <div
                      v-if="rec.conductors.length || rec.ensembles.length"
                      class="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-on-surface"
                    >
                      <span v-if="rec.conductors.length" class="font-semibold">
                        {{ rec.conductors.join(" / ") }}
                      </span>
                      <span v-if="rec.conductors.length && rec.ensembles.length" class="opacity-40">
                        ·
                      </span>
                      <span v-if="rec.ensembles.length" class="text-on-surface-variant">
                        {{ rec.ensembles.join(" / ") }}
                      </span>
                    </div>
                    <div
                      v-if="rec.soloists.length"
                      class="text-xs text-on-surface-variant/80"
                    >
                      <span class="opacity-65">{{ t("classical.works.soloistLabel") }}: </span>
                      <span>{{ rec.soloists.join(" / ") }}</span>
                    </div>
                  </div>

                  <button
                    type="button"
                    class="mt-2 inline-flex max-w-full items-center gap-1.5 text-left text-xs text-on-surface-variant/65 transition-colors hover:text-primary"
                    @click="openRecordingAlbum(rec)"
                  >
                    <IconDisc3 class="size-3.5 shrink-0" />
                    <span class="truncate">
                      {{ rec.albumName }}
                      <template v-if="recordingDiscLabel(rec)">
                        · {{ recordingDiscLabel(rec) }}
                      </template>
                    </span>
                  </button>
                </div>

                <div class="flex shrink-0 flex-wrap items-center gap-1.5 sm:flex-col sm:items-end">
                  <div class="flex items-center gap-1.5">
                    <SButton
                      type="primary"
                      variant="secondary"
                      size="small"
                      round
                      @click="playRecording(rec, 'replace', 0)"
                    >
                      <template #icon><IconPlay class="size-3.5" /></template>
                      {{ t("classical.works.playVersion") }}
                    </SButton>
                    <SButton
                      variant="ghost"
                      size="small"
                      circle
                      :title="t('classical.playWorkNext')"
                      @click="playRecording(rec, 'play-next', 0)"
                    >
                      <template #icon><IconListEnd class="size-4" /></template>
                    </SButton>
                    <SButton
                      variant="ghost"
                      size="small"
                      circle
                      :title="t('classical.queueWork')"
                      @click="playRecording(rec, 'append', 0)"
                    >
                      <template #icon><IconListMusic class="size-4" /></template>
                    </SButton>
                    <SButton
                      variant="ghost"
                      size="small"
                      circle
                      :title="t('classical.playlist.addWorkToPlaylist')"
                      @click="openAddWorkToPlaylist(rec)"
                    >
                      <template #icon><IconListPlus class="size-4" /></template>
                    </SButton>
                    <SButton
                      variant="ghost"
                      size="small"
                      circle
                      :loading="favoriteBusyKey === `recording:${rec.id}`"
                      :title="
                        t(
                          libraryStore.isFavorite('recording', rec.id)
                            ? 'classical.favorites.unfavorite'
                            : 'classical.favorites.favorite',
                        )
                      "
                      @click="toggleRecordingFavorite(rec)"
                    >
                      <template #icon>
                        <IconFavorite
                          v-if="libraryStore.isFavorite('recording', rec.id)"
                          class="size-4 text-primary"
                        />
                        <IconFavoriteOutline v-else class="size-4" />
                      </template>
                    </SButton>
                  </div>
                  <SButton
                    variant="text"
                    size="small"
                    @click="toggleExpanded(rec.id)"
                  >
                    <span>
                      {{
                        expandedIds.has(rec.id)
                          ? t("classical.works.collapseMovements")
                          : t("classical.works.expandMovements", { count: rec.tracks.length })
                      }}
                    </span>
                    <IconChevronDown
                      class="ml-1 size-3.5 transition-transform duration-200"
                      :class="expandedIds.has(rec.id) ? 'rotate-180' : ''"
                    />
                  </SButton>
                </div>
              </div>

              <div
                v-if="expandedIds.has(rec.id)"
                class="mt-3 flex flex-col gap-1 border-0 border-t border-solid border-on-surface/10 pt-3"
              >
                <button
                  v-for="(track, idx) in rec.tracks"
                  :key="track.id"
                  type="button"
                  class="group flex items-center gap-3 rounded-lg px-2.5 py-1.5 text-left transition-colors hover:bg-on-surface/6"
                  :class="media.track?.id === track.id ? 'bg-primary/12 text-primary' : ''"
                  @click="playRecording(rec, 'replace', idx)"
                >
                  <span
                    class="w-6 shrink-0 text-center text-xs font-semibold tabular-nums text-on-surface-variant/55 group-hover:hidden"
                  >
                    {{ track.movementNumber ?? idx + 1 }}
                  </span>
                  <IconPlay class="hidden size-3.5 w-6 shrink-0 text-primary group-hover:block" />
                  <span class="min-w-0 flex-1 line-clamp-2 break-words text-sm leading-snug">
                    {{ movementLabel(track, idx) }}
                  </span>
                  <span class="shrink-0 text-xs tabular-nums text-on-surface-variant/65">
                    {{ formatTime(track.duration) }}
                  </span>
                </button>
              </div>
                </article>
              </template>
            </template>
          </div>
        </div>
      </div>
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
        <div class="mb-3 text-sm">{{ t("classical.works.notFound") }}</div>
        <SButton variant="secondary" @click="loadDetail">
          <template #icon><IconRefreshCw /></template>
          {{ t("common.retry") }}
        </SButton>
      </div>
    </div>

    <div v-else class="flex flex-1 items-center justify-center text-sm text-on-surface-variant/50">
      <IconLayers class="mr-2 size-5 opacity-40" />
      {{ t("classical.works.notFound") }}
    </div>

    <SDialog
      v-model:open="workPlaylistOpen"
      :title="t('classical.playlist.addWorkToPlaylist')"
      width="min(440px, calc(100vw - 32px))"
    >
      <div class="flex flex-col gap-3">
        <div class="flex items-center gap-2">
          <SInput
            v-model="newPlaylistTitle"
            :placeholder="t('collection.name', { type: t('collection.playlist') })"
            clearable
            class="flex-1"
            @keydown.enter="createAndAddRecordingToPlaylist"
          />
          <SButton
            type="primary"
            variant="secondary"
            size="small"
            :disabled="!newPlaylistTitle.trim() || creatingPlaylist"
            :loading="creatingPlaylist"
            @click="createAndAddRecordingToPlaylist"
          >
            <template #icon><IconPlus class="size-3.5" /></template>
            {{ t("common.confirm") }}
          </SButton>
        </div>

        <div
          v-if="playlistStore.localPlaylists.length > 0"
          class="flex max-h-72 flex-col gap-1.5 overflow-y-auto pr-0.5"
        >
          <button
            v-for="pl in playlistStore.localPlaylists"
            :key="pl.id"
            type="button"
            class="flex items-center justify-between gap-3 rounded-xl border border-solid border-on-surface/10 px-3 py-2.5 text-left transition-colors hover:border-primary/35 hover:bg-primary/6"
            :disabled="addingToPlaylistId !== null"
            @click="addRecordingToPlaylist(pl.id)"
          >
            <div class="min-w-0 flex-1">
              <div class="truncate text-sm font-medium text-on-surface">{{ pl.title }}</div>
              <div class="text-xs text-on-surface-variant/60">
                {{ t("common.totalSongs", { count: pl.trackCount }) }}
              </div>
            </div>
            <SLoading v-if="addingToPlaylistId === pl.id" class="size-4 shrink-0 text-primary" />
          </button>
        </div>
        <div v-else class="py-6 text-center text-xs text-on-surface-variant/60">
          {{ t("settings.sidebarCustomize.noPlaylists") }}
        </div>
      </div>
    </SDialog>
  </div>
</template>
