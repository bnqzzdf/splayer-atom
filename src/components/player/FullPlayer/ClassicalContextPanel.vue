<script setup lang="ts">
import type { AlbumMaterialItem } from "@shared/types/library";
import type { NowPlayingWorkContext } from "@shared/types/nowPlaying";
import type { Track } from "@shared/types/player";
import MaterialViewerDialog from "@/components/library/MaterialViewerDialog.vue";
import { folderBrowserClient } from "@/core/folderBrowserClient";
import * as player from "@/core/player";
import { useStatusStore } from "@/stores/status";
import { useMediaStore } from "@/stores/media";
import { queueEntries } from "@/stores/queue";
import { partitionQueueBlocks } from "@/composables/useQueuePanel";
import { useCopyText } from "@/composables/useCopyText";
import { formatFileSize } from "@/utils/format";
import { formatTime } from "@/utils/time";
import { navigateToComposer, navigateToWork } from "@/utils/navigate";
import { getQualityLabel } from "@/utils/quality";
import IconLucideListOrdered from "~icons/lucide/list-ordered";
import IconLucideInfo from "~icons/lucide/info";
import IconLucideBookOpen from "~icons/lucide/book-open";
import IconLucideFileText from "~icons/lucide/file-text";
import IconLucideImage from "~icons/lucide/image";
import IconLucideChevronDown from "~icons/lucide/chevron-down";
import IconLucideCopy from "~icons/lucide/copy";
import IconLucidePlay from "~icons/lucide/play";
import IconLucideVolume2 from "~icons/lucide/volume-2";
import IconLucideLayers from "~icons/lucide/layers";
import IconLucideArrowUpRight from "~icons/lucide/arrow-up-right";

type ContextTab = "movements" | "credits" | "materials";

const props = withDefaults(
  defineProps<{
    track: Track | null;
    workContext: NowPlayingWorkContext | null;
    loading?: boolean;
    trackInfoReady?: boolean;
  }>(),
  {
    loading: false,
    trackInfoReady: false,
  },
);

const emit = defineEmits<{ openTrackInfo: [] }>();

const { t } = useI18n();
const status = useStatusStore();
const media = useMediaStore();
const { copy } = useCopyText();

const activeTab = ref<ContextTab>("movements");
const secondaryExpanded = ref(false);
const viewerOpen = ref(false);
const viewerInitialId = ref<string | null>(null);

const movements = computed(() => props.workContext?.movements ?? []);
const materials = computed<AlbumMaterialItem[]>(() => props.workContext?.materials ?? []);
const primaryMaterials = computed(() =>
  materials.value.filter((item) => item.tier === "primary"),
);
const secondaryMaterials = computed(() =>
  materials.value.filter((item) => item.tier === "secondary"),
);

const workComposer = computed(
  () => props.workContext?.composer || props.track?.composer || "",
);
const composerId = computed(() =>
  props.track?.source === "local" ? (props.workContext?.composerId?.trim() || "") : "",
);
const workId = computed(() =>
  props.track?.source === "local"
    ? (props.workContext?.workId ?? props.track?.workId ?? "").trim()
    : "",
);
const workRecordingCount = computed(() => props.workContext?.workRecordingCount);
const canNavigateToWork = computed(
  () => Boolean(workId.value) && workRecordingCount.value !== 0,
);
const openWork = (): void => {
  if (canNavigateToWork.value && navigateToWork(workId.value)) {
    status.isPlayerExpanded = false;
  }
};
const openComposer = (): void => {
  if (composerId.value && navigateToComposer(composerId.value)) {
    status.isPlayerExpanded = false;
  }
};
const workTitle = computed(
  () => props.workContext?.workTitle || props.track?.workTitle || props.track?.title || "",
);
const catalogNumber = computed(
  () => props.workContext?.catalogNumber || props.track?.catalogNumber || "",
);

const totalWorkDuration = computed(() => {
  if (movements.value.length > 0) {
    return movements.value.reduce((sum, item) => sum + (item.duration || 0), 0);
  }
  return props.track?.duration ?? 0;
});

const uniqueList = (values: Array<string | undefined>): string[] => {
  const result: string[] = [];
  for (const raw of values) {
    const trimmed = raw?.trim();
    if (!trimmed) continue;
    if (result.some((item) => item.toLowerCase() === trimmed.toLowerCase())) continue;
    result.push(trimmed);
  }
  return result;
};

const creditRows = computed<
  Array<{ key: string; label: string; value: string; onClick?: () => void }>
>(() => {
  const ctx = props.workContext;
  const track = props.track;
  const conductors = uniqueList([...(ctx?.conductors ?? []), track?.conductor]);
  const ensembles = uniqueList([...(ctx?.ensembles ?? []), track?.ensemble]);
  const soloists = uniqueList(ctx?.soloists ?? []);
  const artistsFallback =
    conductors.length === 0 && ensembles.length === 0 && soloists.length === 0
      ? uniqueList((track?.artists ?? []).map((artist) => artist.name))
      : [];
  const label = ctx?.label || track?.label || "";
  const albumCatalogNumber = ctx?.albumCatalogNumber || "";
  const recordingDate = ctx?.recordingDate || track?.recordingDate || "";
  const discSubtitle = ctx?.discSubtitle || track?.discSubtitle || "";
  const albumName = track?.album?.name || "";
  const quality = media.detail?.quality ?? track?.quality;
  const formatParts: string[] = [];
  if (quality?.codec && quality.codec.toLowerCase() !== "unknown") {
    formatParts.push(quality.codec.toUpperCase());
  }
  const qLabel = getQualityLabel(quality);
  if (qLabel && !formatParts.includes(qLabel.toUpperCase())) formatParts.push(qLabel);
  if (quality?.bitsPerSample && quality.bitsPerSample > 0 && quality.sampleRate < 2_822_400) {
    const khz = quality.sampleRate / 1000;
    const rateText = Number.isInteger(khz) ? `${khz.toFixed(0)} kHz` : `${khz.toFixed(1)} kHz`;
    formatParts.push(`${quality.bitsPerSample} bit / ${rateText}`);
  } else if (quality?.sampleRate && quality.sampleRate >= 2_822_400) {
    formatParts.push(`${(quality.sampleRate / 1_000_000).toFixed(2)} MHz`);
  }

  const rows: Array<{ key: string; label: string; value: string; onClick?: () => void }> = [
    {
      key: "composer",
      label: t("classical.context.composer"),
      value: workComposer.value,
      onClick: composerId.value ? openComposer : undefined,
    },
    {
      key: "work",
      label: t("classical.context.work"),
      value: ctx?.workTitle || track?.workTitle || "",
      onClick: canNavigateToWork.value ? openWork : undefined,
    },
    { key: "catalogNumber", label: t("classical.context.catalogNo"), value: catalogNumber.value },
    { key: "conductor", label: t("classical.context.conductor"), value: conductors.join(" / ") },
    { key: "ensemble", label: t("classical.context.ensemble"), value: ensembles.join(" / ") },
    { key: "soloists", label: t("classical.context.soloists"), value: soloists.join(" / ") },
    {
      key: "performers",
      label: t("classical.context.performers"),
      value: artistsFallback.join(" / "),
    },
    { key: "recordingDate", label: t("classical.context.recordingDate"), value: recordingDate },
    { key: "label", label: t("classical.context.label"), value: label },
    {
      key: "albumCatalogNumber",
      label: t("classical.context.albumCatalogNo"),
      value: albumCatalogNumber,
    },
    { key: "discSubtitle", label: t("classical.context.discSubtitle"), value: discSubtitle },
    { key: "album", label: t("classical.context.album"), value: albumName },
    { key: "format", label: t("classical.context.format"), value: formatParts.join(" · ") },
  ];
  return rows.filter((row) => row.value.trim().length > 0);
});

const filePath = computed(() => props.track?.cuePath || props.track?.path || "");
const hasMultipleQueueBlocks = computed(
  () => partitionQueueBlocks(queueEntries.value).length > 1,
);

const tabs = computed(() => [
  {
    key: "movements" as const,
    label: t("classical.context.tabMovements"),
    icon: IconLucideListOrdered,
    badge: movements.value.length > 1 ? String(movements.value.length) : "",
  },
  {
    key: "credits" as const,
    label: t("classical.context.tabCredits"),
    icon: IconLucideInfo,
    badge: "",
  },
  {
    key: "materials" as const,
    label: t("classical.context.tabMaterials"),
    icon: IconLucideBookOpen,
    badge: materials.value.length > 0 ? String(materials.value.length) : "",
  },
]);

const isMovementActive = (queueIndex: number, trackId: string): boolean => {
  if (queueIndex === status.playIndex) return true;
  return props.track?.id === trackId && queueIndex < 0;
};

const jumpToMovement = (queueIndex: number): void => {
  if (queueIndex < 0) return;
  void player.playAtIndex(queueIndex);
};

const materialKindLabel = (kind: AlbumMaterialItem["kind"]): string => {
  switch (kind) {
    case "booklet_pdf":
      return t("classical.materials.booklet");
    case "scan_image":
      return t("classical.materials.scan");
    case "liner_text":
      return t("classical.materials.linerText");
    case "rip_log":
      return t("classical.materials.ripLog");
    case "cue_sheet":
      return t("classical.materials.cueSheet");
  }
};

const scanThumbnailUrl = (path: string): string =>
  path.toLowerCase().endsWith(".gif")
    ? folderBrowserClient.materialUrl(path)
    : folderBrowserClient.thumbnailUrl(path);

const openMaterial = (item: AlbumMaterialItem): void => {
  viewerInitialId.value = item.id;
  viewerOpen.value = true;
};

const formatMovementNo = (movementNumber: number | undefined, index: number): string =>
  String(movementNumber && movementNumber > 0 ? movementNumber : index + 1).padStart(2, "0");

watch(
  () => props.track?.id,
  () => {
    secondaryExpanded.value = false;
  },
);
</script>

<template>
  <div class="flex h-full min-h-0 flex-col text-cover">
    <div class="shrink-0 flex items-center gap-1.5 pb-3">
      <button
        v-for="tab in tabs"
        :key="tab.key"
        type="button"
        class="inline-flex items-center gap-1.5 rounded-full border border-solid px-3 py-1.5 text-xs font-medium transition-colors"
        :class="
          activeTab === tab.key
            ? 'border-cover/30 bg-cover/16 text-cover'
            : 'border-transparent bg-cover/5 text-cover/60 hover:bg-cover/10 hover:text-cover/85'
        "
        @click="activeTab = tab.key"
      >
        <component :is="tab.icon" class="size-3.5 shrink-0" />
        <span>{{ tab.label }}</span>
        <span
          v-if="tab.badge"
          class="rounded-full bg-cover/15 px-1.5 py-0.2 text-[10px] tabular-nums leading-tight"
        >
          {{ tab.badge }}
        </span>
      </button>
    </div>

    <div
      class="min-h-0 flex-1 overflow-y-auto pr-1 [&::-webkit-scrollbar-thumb]:bg-cover/25 [&::-webkit-scrollbar-thumb:hover]:bg-cover/45"
    >
      <div
        v-if="loading && !workContext"
        class="flex h-40 items-center justify-center gap-2 text-sm text-cover/50"
      >
        <SLoading class="size-4" />
        <span>{{ t("common.loading") }}</span>
      </div>

      <div v-else-if="activeTab === 'movements'" class="flex flex-col gap-3 pb-6">
        <div
          v-if="workComposer || workTitle"
          class="rounded-xl border border-solid border-cover/12 bg-cover/6 px-4 py-3"
        >
          <div class="flex items-start justify-between gap-2">
            <div class="min-w-0 flex-1">
              <div
                v-if="workComposer"
                class="text-xs font-medium text-cover/60"
                :class="composerId ? 'cursor-pointer transition-colors hover:text-cover/90' : ''"
                @click="composerId ? openComposer() : undefined"
              >
                {{ workComposer }}
              </div>
              <div
                class="mt-0.5 text-base font-semibold leading-snug text-cover break-words"
                :class="canNavigateToWork ? 'cursor-pointer underline-offset-2 hover:underline' : ''"
                :title="canNavigateToWork ? t('classical.player.openWorkTooltip') : undefined"
                @click="canNavigateToWork ? openWork() : undefined"
              >
                {{ workTitle }}
                <span v-if="catalogNumber && !workTitle.includes(catalogNumber)" class="text-cover/60 font-normal">
                  · {{ catalogNumber }}
                </span>
              </div>
            </div>
            <SButton
              v-if="canNavigateToWork"
              type="cover"
              variant="ghost"
              size="tiny"
              round
              class="shrink-0"
              data-testid="context-panel-work-link"
              :title="t('classical.player.openWorkTooltip')"
              @click="openWork"
            >
              <template #icon><IconLucideLayers class="size-3.5" /></template>
              <span>
                {{
                  (workRecordingCount ?? 0) > 1
                    ? t("classical.player.versionsAction", { count: workRecordingCount })
                    : t("classical.player.openWork")
                }}
              </span>
              <IconLucideArrowUpRight class="size-3 opacity-75" />
            </SButton>
          </div>
          <div class="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-xs text-cover/55 tabular-nums">
            <div class="flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <span v-if="movements.length > 0">
                {{ t("classical.movementsCount", { count: movements.length }) }}
              </span>
              <span v-if="movements.length > 0 && totalWorkDuration > 0" class="opacity-40">·</span>
              <span v-if="totalWorkDuration > 0">
                {{ t("collection.totalDuration", { time: formatTime(totalWorkDuration) }) }}
              </span>
            </div>
            <div v-if="hasMultipleQueueBlocks" class="flex items-center gap-1">
              <SButton
                type="cover"
                variant="ghost"
                size="tiny"
                round
                :title="t('classical.player.prevWork')"
                @click="player.prevWork()"
              >
                <template #icon><IconLucideChevronsLeft class="size-3.5" /></template>
                {{ t("classical.player.prevWork") }}
              </SButton>
              <SButton
                type="cover"
                variant="ghost"
                size="tiny"
                round
                :title="t('classical.player.nextWork')"
                @click="player.nextWork()"
              >
                <template #icon><IconLucideChevronsRight class="size-3.5" /></template>
                {{ t("classical.player.nextWork") }}
              </SButton>
            </div>
          </div>
        </div>

        <ul v-if="movements.length > 0" class="m-0 flex list-none flex-col gap-1 p-0">
          <li v-for="(item, index) in movements" :key="`${item.trackId}:${item.queueIndex}`">
            <button
              type="button"
              class="group flex w-full items-start gap-3 rounded-xl px-3 py-2.5 text-left transition-colors"
              :class="
                isMovementActive(item.queueIndex, item.trackId)
                  ? 'bg-cover/16 text-cover'
                  : 'text-cover/75 hover:bg-cover/8 hover:text-cover'
              "
              @click="jumpToMovement(item.queueIndex)"
            >
              <span class="mt-0.5 flex w-6 shrink-0 items-center justify-center">
                <IconLucideVolume2
                  v-if="isMovementActive(item.queueIndex, item.trackId)"
                  class="size-4 text-cover"
                />
                <template v-else>
                  <span class="text-xs font-semibold tabular-nums text-cover/45 group-hover:hidden">
                    {{ formatMovementNo(item.movementNumber, index) }}
                  </span>
                  <IconLucidePlay class="hidden size-3.5 text-cover group-hover:block" />
                </template>
              </span>
              <span class="min-w-0 flex-1 line-clamp-2 break-words text-sm leading-snug">
                {{ item.movementTitle || item.title }}
              </span>
              <span
                v-if="item.duration > 0"
                class="mt-0.5 shrink-0 text-xs tabular-nums text-cover/50"
              >
                {{ formatTime(item.duration) }}
              </span>
            </button>
          </li>
        </ul>

        <div
          v-else-if="track"
          class="rounded-xl border border-solid border-cover/10 bg-cover/5 px-4 py-3 text-sm text-cover/70"
        >
          <div class="flex items-start justify-between gap-3">
            <span class="line-clamp-2 break-words font-medium text-cover">{{ track.title }}</span>
            <span v-if="track.duration > 0" class="shrink-0 text-xs tabular-nums text-cover/55">
              {{ formatTime(track.duration) }}
            </span>
          </div>
          <p class="mt-1.5 text-xs text-cover/50">
            {{ t("classical.context.singleMovementHint") }}
          </p>
        </div>
      </div>

      <div v-else-if="activeTab === 'credits'" class="flex flex-col gap-3 pb-6">
        <dl
          v-if="creditRows.length > 0"
          class="m-0 grid grid-cols-[minmax(5.5rem,auto)_minmax(0,1fr)] gap-x-4 gap-y-2.5 rounded-xl border border-solid border-cover/12 bg-cover/6 px-4 py-3.5 text-sm"
        >
          <template v-for="row in creditRows" :key="row.key">
            <dt class="text-xs leading-5 text-cover/50">{{ row.label }}</dt>
            <dd class="m-0 break-words leading-5 text-cover/90">
              <button
                v-if="row.onClick"
                type="button"
                class="inline-flex max-w-full items-center gap-1 border-none bg-transparent p-0 text-left text-inherit underline-offset-2 hover:underline cursor-pointer"
                @click="row.onClick"
              >
                <span class="min-w-0 break-words">{{ row.value }}</span>
                <IconLucideArrowUpRight class="size-3 shrink-0 opacity-65" />
              </button>
              <template v-else>{{ row.value }}</template>
            </dd>
          </template>
        </dl>

        <div
          v-if="filePath"
          class="flex items-start gap-2.5 rounded-xl border border-solid border-cover/10 bg-cover/5 px-4 py-3"
        >
          <div class="min-w-0 flex-1">
            <div class="text-xs text-cover/50">{{ t("classical.context.filePath") }}</div>
            <div class="mt-0.5 break-all font-mono text-xs leading-relaxed text-cover/75">
              {{ filePath }}
            </div>
          </div>
          <SButton
            type="cover"
            variant="ghost"
            size="small"
            circle
            class="shrink-0"
            :title="t('songList.context.copyPath')"
            @click="copy(filePath)"
          >
            <template #icon><IconLucideCopy class="size-3.5" /></template>
          </SButton>
        </div>

        <div
          v-if="creditRows.length === 0 && !filePath"
          class="py-10 text-center text-sm text-cover/45"
        >
          {{ t("classical.context.emptyCredits") }}
        </div>
      </div>

      <div v-else class="flex flex-col gap-4 pb-6">
        <section v-if="primaryMaterials.length > 0" class="flex flex-col gap-2">
          <div class="text-xs font-medium text-cover/55">
            {{ t("classical.materials.primarySection") }}
          </div>
          <div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <button
              v-for="item in primaryMaterials"
              :key="item.id"
              type="button"
              class="flex min-w-0 items-center gap-3 rounded-xl border border-solid border-cover/12 bg-cover/8 p-2.5 text-left transition-colors hover:border-cover/25 hover:bg-cover/14"
              @click="openMaterial(item)"
            >
              <img
                v-if="item.kind === 'scan_image'"
                :src="scanThumbnailUrl(item.path)"
                :alt="item.name"
                class="size-11 shrink-0 rounded-lg bg-cover/10 object-cover"
                loading="lazy"
              />
              <div
                v-else
                class="flex size-11 shrink-0 items-center justify-center rounded-lg bg-cover/12 text-cover/85"
              >
                <IconLucideBookOpen v-if="item.kind === 'booklet_pdf'" class="size-5" />
                <IconLucideImage v-else class="size-5" />
              </div>
              <div class="min-w-0 flex-1">
                <div class="truncate text-sm font-medium text-cover">{{ item.name }}</div>
                <div class="mt-0.5 text-xs text-cover/55 tabular-nums">
                  {{ materialKindLabel(item.kind) }}
                  <template v-if="item.size > 0"> · {{ formatFileSize(item.size) }}</template>
                </div>
              </div>
            </button>
          </div>
        </section>

        <section v-if="secondaryMaterials.length > 0" class="flex flex-col gap-2">
          <button
            type="button"
            class="flex items-center justify-between rounded-lg px-1 py-1 text-xs font-medium text-cover/55 transition-colors hover:text-cover/80"
            @click="secondaryExpanded = !secondaryExpanded"
          >
            <span>
              {{ t("classical.materials.secondarySection") }} ({{ secondaryMaterials.length }})
            </span>
            <IconLucideChevronDown
              class="size-3.5 transition-transform duration-200"
              :class="secondaryExpanded ? 'rotate-180' : ''"
            />
          </button>
          <div v-if="secondaryExpanded" class="flex flex-col gap-1.5">
            <button
              v-for="item in secondaryMaterials"
              :key="item.id"
              type="button"
              class="flex min-w-0 items-center gap-2.5 rounded-xl border border-solid border-cover/10 bg-cover/5 px-3 py-2 text-left transition-colors hover:bg-cover/10"
              @click="openMaterial(item)"
            >
              <IconLucideFileText class="size-4 shrink-0 text-cover/60" />
              <div class="min-w-0 flex-1">
                <div class="truncate text-xs font-medium text-cover/85">{{ item.name }}</div>
                <div class="text-[11px] text-cover/50 tabular-nums">
                  {{ materialKindLabel(item.kind) }}
                  <template v-if="item.size > 0"> · {{ formatFileSize(item.size) }}</template>
                </div>
              </div>
            </button>
          </div>
        </section>

        <div
          v-if="trackInfoReady"
          class="flex items-center justify-between gap-3 rounded-xl border border-solid border-cover/12 bg-cover/6 px-4 py-3"
        >
          <div class="min-w-0">
            <div class="text-sm font-medium text-cover">{{ t("trackInfo.name") }}</div>
            <div class="mt-0.5 text-xs text-cover/55">
              {{ t("classical.context.externalTrackInfoHint") }}
            </div>
          </div>
          <SButton type="cover" variant="secondary" size="small" round @click="emit('openTrackInfo')">
            {{ t("classical.context.openTrackInfo") }}
          </SButton>
        </div>

        <div
          v-if="primaryMaterials.length === 0 && secondaryMaterials.length === 0 && !trackInfoReady"
          class="py-10 text-center text-sm text-cover/45"
        >
          {{ t("classical.materials.empty") }}
        </div>
      </div>
    </div>

    <MaterialViewerDialog
      v-model:open="viewerOpen"
      :materials="materials"
      :initial-material-id="viewerInitialId"
      :title="track?.album?.name || workTitle"
      cover
    />
  </div>
</template>
