<script setup lang="ts">
defineOptions({ name: "Stats" });

import type { ClassicalPersonRole } from "@shared/types/library";
import type {
  DailyPlayStats,
  FormatDistributionItem,
  HourlyPlayStats,
  LibraryStats,
  StatsSortMode,
  TopAlbum,
  TopArtist,
  TopComposerStat,
  TopPerformerStat,
  TopTrack,
  TopWorkStat,
} from "@shared/types/stats";
import { useFloatingPlayerBar } from "@/composables/useFloatingPlayerBar";
import { statsClient } from "@/core/statsClient";
import StatsClassicalTopList from "@/components/stats/StatsClassicalTopList.vue";
import StatsFormatDistribution from "@/components/stats/StatsFormatDistribution.vue";

const { t } = useI18n();
const { isFloatingBar } = useFloatingPlayerBar();

const sortMode = ref<StatsSortMode>("duration");
const performerRole = ref<ClassicalPersonRole | "all">("all");

const libraryStats = ref<LibraryStats | null>(null);
const daily = ref<DailyPlayStats[]>([]);
const hourly = ref<HourlyPlayStats[]>([]);
const formatDistribution = shallowRef<FormatDistributionItem[]>([]);
const topComposers = shallowRef<TopComposerStat[]>([]);
const topWorks = shallowRef<TopWorkStat[]>([]);
const topPerformers = shallowRef<TopPerformerStat[]>([]);
const topSongs = shallowRef<TopTrack[]>([]);
const topAlbums = shallowRef<TopAlbum[]>([]);
const topArtists = shallowRef<TopArtist[]>([]);
const loading = ref(true);
const rankingLoading = ref(false);
let disposed = false;
let rankingRequestSeq = 0;

onBeforeUnmount(() => {
  disposed = true;
});

const loadRankings = async (sort: StatsSortMode, role: ClassicalPersonRole | "all"): Promise<void> => {
  const seq = ++rankingRequestSeq;
  rankingLoading.value = true;
  try {
    const [composers, works, performers, songs, albums, artists] = await Promise.allSettled([
      statsClient.getTopComposers(10, sort),
      statsClient.getTopWorks(10, sort),
      statsClient.getTopPerformers(10, sort, role),
      statsClient.getTopTracks(10, sort),
      statsClient.getTopAlbums(10, sort),
      statsClient.getTopArtists(10),
    ]);
    if (disposed || seq !== rankingRequestSeq) return;
    if (composers.status === "fulfilled") topComposers.value = composers.value;
    if (works.status === "fulfilled") topWorks.value = works.value;
    if (performers.status === "fulfilled") topPerformers.value = performers.value;
    if (songs.status === "fulfilled") topSongs.value = songs.value;
    if (albums.status === "fulfilled") topAlbums.value = albums.value;
    if (artists.status === "fulfilled") topArtists.value = artists.value;
  } finally {
    if (!disposed && seq === rankingRequestSeq) rankingLoading.value = false;
  }
};

const loadAll = async (): Promise<void> => {
  loading.value = true;
  try {
    const [library, history, hourlyHistory, distribution] = await Promise.allSettled([
      statsClient.getLibraryStats(),
      statsClient.getPlayHistoryDaily(90),
      statsClient.getPlayHistoryHourly(),
      statsClient.getFormatDistribution(),
      loadRankings(sortMode.value, performerRole.value),
    ]);
    if (disposed) return;
    if (library.status === "fulfilled") libraryStats.value = library.value;
    if (history.status === "fulfilled") daily.value = history.value;
    if (hourlyHistory.status === "fulfilled") hourly.value = hourlyHistory.value;
    if (distribution.status === "fulfilled") formatDistribution.value = distribution.value;
  } finally {
    if (!disposed) loading.value = false;
  }
};

watch(sortMode, (nextSort) => {
  void loadRankings(nextSort, performerRole.value);
});

watch(performerRole, async (nextRole) => {
  const res = await statsClient.getTopPerformers(10, sortMode.value, nextRole).catch(() => null);
  if (!disposed && res) topPerformers.value = res;
});

onMounted(() => {
  void loadAll();
});
</script>

<template>
  <div class="h-full overflow-y-auto [scrollbar-gutter:stable]">
    <div
      class="mx-auto flex max-w-[1400px] flex-col gap-5 px-3 sm:px-5 pt-2"
      :class="isFloatingBar ? 'pb-28' : 'pb-6 sm:pb-10'"
    >
      <div class="flex flex-wrap items-center justify-between gap-3">
        <h1 class="m-0 text-3xl font-bold text-on-surface text-balance">
          {{ t("stats.label") }}
        </h1>

        <div class="flex items-center gap-1 rounded-full bg-on-surface/6 p-1">
          <button
            type="button"
            class="rounded-full px-3.5 py-1.5 text-xs font-medium transition-colors"
            :class="
              sortMode === 'duration'
                ? 'bg-primary text-on-primary shadow-xs'
                : 'text-on-surface-variant hover:text-on-surface'
            "
            @click="sortMode = 'duration'"
          >
            {{ t("stats.sortByDuration") }}
          </button>
          <button
            type="button"
            class="rounded-full px-3.5 py-1.5 text-xs font-medium transition-colors"
            :class="
              sortMode === 'plays'
                ? 'bg-primary text-on-primary shadow-xs'
                : 'text-on-surface-variant hover:text-on-surface'
            "
            @click="sortMode = 'plays'"
          >
            {{ t("stats.sortByPlays") }}
          </button>
        </div>
      </div>

      <StatsOverview :stats="libraryStats" />

      <StatsClassicalTopList
        :composers="topComposers"
        :works="topWorks"
        :performers="topPerformers"
        :sort="sortMode"
        :performer-role="performerRole"
        :loading="loading || rankingLoading"
        @update:performer-role="performerRole = $event"
      />

      <StatsFormatDistribution :items="formatDistribution" :loading="loading" />

      <StatsHeatmap :daily="daily" :hourly="hourly" :stats="libraryStats" :loading="loading" />

      <StatsTopList
        :songs="topSongs"
        :albums="topAlbums"
        :artists="topArtists"
        :loading="loading || rankingLoading"
      />
    </div>
  </div>
</template>
