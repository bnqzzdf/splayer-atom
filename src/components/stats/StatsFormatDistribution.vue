<script setup lang="ts">
import type { AudioFormatBucket } from "@shared/types/library";
import type { FormatDistributionItem } from "@shared/types/stats";
import StatsDonutChart from "./StatsDonutChart.vue";
import IconLucideAudioLines from "~icons/lucide/audio-lines";

const props = defineProps<{
  items: FormatDistributionItem[];
  loading: boolean;
}>();

const { t } = useI18n();

const mode = ref<"library" | "listening">("library");

const BUCKET_ORDER: AudioFormatBucket[] = ["dsd", "hires", "cd", "lossy"];
const BUCKET_OPACITY: Record<AudioFormatBucket, number> = {
  dsd: 0.95,
  hires: 0.72,
  cd: 0.48,
  lossy: 0.26,
};

const formatDurationShort = (ms: number): string => {
  if (!ms || ms <= 0) return "0m";
  const totalMin = Math.max(1, Math.round(ms / 60_000));
  const hours = Math.floor(totalMin / 60);
  const mins = totalMin % 60;
  if (hours > 0) return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
  return `${mins}m`;
};

const orderedItems = computed<FormatDistributionItem[]>(() => {
  const byBucket = new Map(props.items.map((item) => [item.bucket, item]));
  return BUCKET_ORDER.map(
    (bucket) =>
      byBucket.get(bucket) ?? {
        bucket,
        trackCount: 0,
        playCount: 0,
        listenedMs: 0,
      },
  );
});

const totalValue = computed(() =>
  orderedItems.value.reduce(
    (sum, item) => sum + (mode.value === "library" ? item.trackCount : item.listenedMs),
    0,
  ),
);

const totalTracks = computed(() =>
  orderedItems.value.reduce((sum, item) => sum + item.trackCount, 0),
);

const totalListenedMs = computed(() =>
  orderedItems.value.reduce((sum, item) => sum + item.listenedMs, 0),
);

const rows = computed(() => {
  const total = totalValue.value;
  return orderedItems.value.map((item) => {
    const metric = mode.value === "library" ? item.trackCount : item.listenedMs;
    const percent = total > 0 ? (metric / total) * 100 : 0;
    return {
      ...item,
      label: t(`stats.bucket.${item.bucket}`),
      opacity: BUCKET_OPACITY[item.bucket],
      percent,
    };
  });
});

const donutSegments = computed(() =>
  rows.value
    .filter((row) => row.percent > 0)
    .map((row) => ({
      id: row.bucket,
      percent: row.percent,
      opacity: row.opacity,
    })),
);

const hiresAndDsdPercent = computed(() => {
  if (totalValue.value <= 0) return 0;
  const hiResTotal = rows.value
    .filter((row) => row.bucket === "dsd" || row.bucket === "hires")
    .reduce((sum, row) => sum + row.percent, 0);
  return Math.round(hiResTotal);
});
</script>

<template>
  <SCard radius="xl" size="small" class="overflow-hidden">
    <template #header>
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div class="flex items-center gap-3">
          <div
            class="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary/12 text-primary"
          >
            <IconLucideAudioLines class="size-5" />
          </div>
          <div class="min-w-0">
            <h3 class="truncate text-base font-semibold text-on-surface">
              {{ t("stats.formatDistribution") }}
            </h3>
            <p class="text-xs text-on-surface-variant/55">
              {{
                mode === "library"
                  ? t("common.totalSongs", { count: totalTracks })
                  : formatDurationShort(totalListenedMs)
              }}
            </p>
          </div>
        </div>

        <div class="flex items-center gap-1 rounded-full bg-on-surface/5 p-1">
          <button
            type="button"
            class="rounded-full px-3 py-1 text-xs font-medium transition-colors"
            :class="
              mode === 'library'
                ? 'bg-primary text-on-primary shadow-xs'
                : 'text-on-surface-variant hover:text-on-surface'
            "
            @click="mode = 'library'"
          >
            {{ t("stats.formatByLibrary") }}
          </button>
          <button
            type="button"
            class="rounded-full px-3 py-1 text-xs font-medium transition-colors"
            :class="
              mode === 'listening'
                ? 'bg-primary text-on-primary shadow-xs'
                : 'text-on-surface-variant hover:text-on-surface'
            "
            @click="mode = 'listening'"
          >
            {{ t("stats.formatByListening") }}
          </button>
        </div>
      </div>
    </template>

    <div v-if="loading" class="flex min-h-40 items-center justify-center">
      <SLoading class="size-6 text-primary/60" />
    </div>

    <div
      v-else-if="totalTracks > 0 || totalListenedMs > 0"
      class="flex flex-col items-center gap-6 py-2 sm:flex-row sm:items-center"
    >
      <StatsDonutChart v-if="donutSegments.length > 0" :segments="donutSegments">
        <span class="text-xl font-bold leading-none text-on-surface tabular-nums">
          {{ hiresAndDsdPercent }}%
        </span>
        <span class="mt-1 text-[10px] font-medium text-on-surface-variant/60">
          DSD / Hi-Res
        </span>
      </StatsDonutChart>
      <div
        v-else
        class="flex size-32 shrink-0 flex-col items-center justify-center rounded-full border-4 border-on-surface/8 text-center"
      >
        <span class="text-sm font-semibold text-on-surface-variant/50">--</span>
      </div>

      <div class="grid flex-1 w-full grid-cols-1 gap-3 sm:grid-cols-2">
        <div
          v-for="row in rows"
          :key="row.bucket"
          class="flex flex-col gap-1.5 rounded-xl bg-on-surface/3 px-3.5 py-2.5"
        >
          <div class="flex items-center justify-between gap-2">
            <div class="flex items-center gap-2 min-w-0">
              <span
                class="size-2.5 shrink-0 rounded-full"
                :style="{
                  backgroundColor: 'rgb(var(--s-primary))',
                  opacity: row.opacity,
                }"
              />
              <span class="truncate text-sm font-medium text-on-surface">{{ row.label }}</span>
            </div>
            <span class="shrink-0 text-sm font-semibold tabular-nums text-on-surface">
              {{ row.percent > 0 && row.percent < 1 ? "<1" : Math.round(row.percent) }}%
            </span>
          </div>

          <div class="h-1.5 w-full overflow-hidden rounded-full bg-on-surface/8">
            <div
              class="h-full rounded-full transition-all duration-300"
              :style="{
                width: `${Math.min(100, row.percent)}%`,
                backgroundColor: 'rgb(var(--s-primary))',
                opacity: row.opacity,
              }"
            />
          </div>

          <div
            class="flex items-center justify-between gap-2 text-[11px] text-on-surface-variant/60 tabular-nums"
          >
            <span>
              {{ t("stats.formatTracksAndPlays", { tracks: row.trackCount, plays: row.playCount }) }}
            </span>
            <span>{{ formatDurationShort(row.listenedMs) }}</span>
          </div>
        </div>
      </div>
    </div>

    <div
      v-else
      class="flex min-h-36 flex-col items-center justify-center gap-2 rounded-2xl bg-on-surface/3 text-on-surface-variant/40"
    >
      <IconLucideAudioLines class="size-7" />
      <span class="text-sm">{{ t("stats.noData") }}</span>
    </div>
  </SCard>
</template>
