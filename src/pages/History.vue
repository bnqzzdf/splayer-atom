<script setup lang="ts">
defineOptions({ name: "History" });

import type { PlaybackContext } from "@shared/types/player";
import type { RecentWorkHistoryItem } from "@shared/types/stats";
import { useHistoryStore } from "@/stores/history";
import { useFloatingPlayerBar } from "@/composables/useFloatingPlayerBar";
import SongList from "@/components/list/SongList.vue";
import * as player from "@/core/player";

const { t, locale } = useI18n();
const router = useRouter();
const history = useHistoryStore();
const { isFloatingBar } = useFloatingPlayerBar();

const playbackContext = computed<PlaybackContext>(() => ({
  originId: "history",
  originType: "page",
  originName: t("history.title"),
}));

const activeTab = ref<"works" | "tracks">("works");
const userPickedTab = ref(false);
const searchQuery = ref("");

const selectTab = (tab: "works" | "tracks"): void => {
  userPickedTab.value = true;
  activeTab.value = tab;
};

watch(
  () => [history.loaded, history.recentWorks.length, history.tracks.length] as const,
  ([loaded, worksCount, tracksCount]) => {
    if (!loaded || userPickedTab.value) return;
    activeTab.value = worksCount > 0 || tracksCount === 0 ? "works" : "tracks";
  },
  { immediate: true },
);

const filteredWorks = computed<RecentWorkHistoryItem[]>(() => {
  const q = searchQuery.value.trim().toLowerCase();
  if (!q) return history.recentWorks;
  return history.recentWorks.filter((item) => {
    const haystack = [item.workTitle, item.composer, item.conductor, item.albumName]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
    return haystack.includes(q);
  });
});

const formatDuration = (ms: number): string => {
  if (!ms || ms <= 0) return "0m";
  const totalSec = Math.round(ms / 1000);
  const mins = Math.floor(totalSec / 60);
  const hours = Math.floor(mins / 60);
  if (hours > 0) return `${hours}h ${mins % 60}m`;
  if (mins > 0) return `${mins}m`;
  return `${totalSec}s`;
};

const formatPlayedAt = (ts: number): string => {
  if (!ts) return "";
  try {
    return new Intl.DateTimeFormat(locale.value, {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(ts));
  } catch {
    return "";
  }
};

const handlePlayAll = (): void => {
  if (activeTab.value === "works" && filteredWorks.value.length > 0) {
    const first = filteredWorks.value[0];
    if (first && first.tracks.length > 0) {
      void handlePlayWork(first);
      return;
    }
  }
  if (history.tracks.length === 0) return;
  void player.playFrom(history.tracks, 0, playbackContext.value);
};

const handlePlayWork = async (item: RecentWorkHistoryItem): Promise<void> => {
  if (item.tracks.length === 0) return;
  await player.playWork(item.tracks, {
    workId: item.workId,
    workTitle: item.workTitle,
    action: "replace",
    autoPlay: true,
    context: playbackContext.value,
  });
};

const openWork = (item: RecentWorkHistoryItem): void => {
  if (item.workId) {
    void router.push(`/work/${encodeURIComponent(item.workId)}`);
  }
};

const handleRefresh = (): void => {
  void history.refresh();
};

onMounted(() => {
  void history.load();
});

onActivated(() => {
  void history.refresh();
});
</script>

<template>
  <div class="flex flex-col h-full">
    <div class="shrink-0 px-5 pb-3">
      <div class="flex flex-wrap items-baseline justify-between gap-2 mt-2 mb-4">
        <div class="flex flex-wrap items-baseline gap-3">
          <h1 class="text-3xl font-bold text-on-surface text-balance">{{ t("history.title") }}</h1>
          <span
            v-if="activeTab === 'works' && history.recentWorks.length > 0"
            class="text-sm text-on-surface-variant/55"
          >
            {{ t("history.worksCount", { count: history.recentWorks.length }) }}
          </span>
          <span
            v-else-if="activeTab === 'tracks' && history.tracks.length > 0"
            class="text-sm text-on-surface-variant/55 flex items-center gap-1"
          >
            <IconLucideMusic class="size-3.5" />
            {{ t("common.totalSongs", { count: history.tracks.length }) }}
          </span>
        </div>
        <span class="text-xs text-on-surface-variant/50">
          {{ t("history.coreSyncedHint") }}
        </span>
      </div>

      <div class="flex flex-wrap items-center justify-between gap-3 sm:gap-4">
        <div class="flex flex-wrap items-center gap-3">
          <div class="flex items-center gap-1 rounded-full bg-on-surface/6 p-1">
            <button
              type="button"
              class="rounded-full px-3.5 py-1.5 text-xs font-medium transition-colors"
              :class="
                activeTab === 'works'
                  ? 'bg-primary text-on-primary shadow-xs'
                  : 'text-on-surface-variant hover:text-on-surface'
              "
              @click="selectTab('works')"
            >
              {{ t("history.tabWorks") }}
            </button>
            <button
              type="button"
              class="rounded-full px-3.5 py-1.5 text-xs font-medium transition-colors"
              :class="
                activeTab === 'tracks'
                  ? 'bg-primary text-on-primary shadow-xs'
                  : 'text-on-surface-variant hover:text-on-surface'
              "
              @click="selectTab('tracks')"
            >
              {{ t("history.tabTracks") }}
            </button>
          </div>

          <SButton
            type="primary"
            variant="secondary"
            round
            :disabled="
              activeTab === 'works'
                ? filteredWorks.length === 0
                : history.tracks.length === 0
            "
            @click="handlePlayAll"
          >
            <template #icon>
              <IconLucidePlay />
            </template>
            {{ t("common.playAll") }}
          </SButton>

          <SButton
            variant="secondary"
            circle
            :title="t('history.refresh')"
            :disabled="history.loading"
            @click="handleRefresh"
          >
            <template #icon>
              <IconLucideRefreshCw :class="history.loading ? 'animate-spin' : ''" />
            </template>
          </SButton>
        </div>

        <div class="flex items-center gap-3">
          <SInput
            v-model="searchQuery"
            :placeholder="t('common.search')"
            clearable
            round
            class="w-full sm:w-44 sm:focus-within:w-60"
            data-search-input
          >
            <template #prefix>
              <IconLucideSearch class="size-4 text-on-surface-variant/40 shrink-0" />
            </template>
          </SInput>
        </div>
      </div>
    </div>

    <div
      v-if="history.loading && !history.loaded"
      class="flex-1 flex items-center justify-center"
    >
      <SLoading class="size-7 text-primary/60" />
    </div>

    <Transition v-else name="fade" mode="out-in" :duration="150">
      <div
        v-if="activeTab === 'works' && filteredWorks.length > 0"
        key="works-list"
        class="flex-1 min-h-0 overflow-y-auto px-5"
        :class="isFloatingBar ? 'pb-28' : 'pb-6'"
      >
        <div class="flex flex-col gap-2.5 pt-1">
          <div
            v-for="item in filteredWorks"
            :key="item.id"
            class="group flex items-center gap-3.5 rounded-2xl border border-solid border-on-surface/8 bg-on-surface/3 p-3 transition-colors hover:bg-on-surface/6"
          >
            <SImg
              :src="item.cover"
              :alt="item.workTitle"
              class="size-15 shrink-0 rounded-xl ring-1 ring-inset ring-black/10 dark:ring-white/10"
            />
            <div class="min-w-0 flex-1">
              <div class="flex items-center gap-2">
                <button
                  v-if="item.workId"
                  type="button"
                  class="line-clamp-2 break-words text-left text-sm font-semibold leading-snug text-on-surface hover:text-primary transition-colors"
                  @click="openWork(item)"
                >
                  {{ item.workTitle }}
                </button>
                <div
                  v-else
                  class="line-clamp-2 break-words text-sm font-semibold leading-snug text-on-surface"
                >
                  {{ item.workTitle }}
                </div>
              </div>

              <div class="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-on-surface-variant/70">
                <span v-if="item.composer" class="font-medium text-on-surface/85">
                  {{ item.composer }}
                </span>
                <span v-if="item.conductor">· {{ item.conductor }}</span>
                <span v-if="item.albumName" class="truncate text-on-surface-variant/55">
                  · {{ item.albumName }}
                </span>
              </div>

              <div class="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-on-surface-variant/55 tabular-nums">
                <span>{{ t("classical.movementsCount", { count: item.trackCount }) }}</span>
                <span>{{ t("history.listenedDuration", { time: formatDuration(item.listenedMs) }) }}</span>
                <span v-if="item.lastPlayedAt">{{ formatPlayedAt(item.lastPlayedAt) }}</span>
              </div>
            </div>

            <div class="shrink-0 flex items-center gap-1.5">
              <SButton
                type="primary"
                variant="secondary"
                size="small"
                round
                :disabled="item.tracks.length === 0"
                @click="handlePlayWork(item)"
              >
                <template #icon><IconLucidePlay /></template>
                {{ t("classical.playWork") }}
              </SButton>
            </div>
          </div>
        </div>
      </div>

      <div
        v-else-if="activeTab === 'works'"
        key="works-empty"
        class="flex-1 flex items-center justify-center"
      >
        <div class="text-center text-on-surface-variant/50 px-6">
          <IconLucideHistory class="size-12 mx-auto mb-3 opacity-30" />
          <div class="text-sm">{{ t("history.emptyWorks") }}</div>
        </div>
      </div>

      <div v-else-if="history.tracks.length > 0" key="tracks-list" class="flex-1 min-h-0">
        <SongList
          :items="history.tracks"
          :search-query="searchQuery"
          :playback-context="playbackContext"
          :show-size="false"
          enable-sort
          sort-scope="history"
        />
      </div>

      <div v-else key="tracks-empty" class="flex-1 flex items-center justify-center">
        <div class="text-center text-on-surface-variant/50 px-6">
          <IconLucideHistory class="size-12 mx-auto mb-3 opacity-30" />
          <div class="text-sm">{{ t("history.empty") }}</div>
        </div>
      </div>
    </Transition>
  </div>
</template>
