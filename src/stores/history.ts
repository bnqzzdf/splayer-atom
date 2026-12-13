import type { Track } from "@shared/types/player";
import type { RecentWorkHistoryItem } from "@shared/types/stats";
import { statsClient } from "@/core/statsClient";

const MAX_PROJECTION_ENTRIES = 200;
const RECENT_TRACKS_LIMIT = 100;
const RECENT_WORKS_LIMIT = 50;
const REFRESH_DEBOUNCE_MS = 1200;

export interface HistoryEntry {
  track: Track;
  playedAt: number;
  listenedMs?: number;
  completed?: boolean;
}

const keyOf = (track: Track): string => `${track.source}:${track.id}`;

export const useHistoryStore = defineStore("history", () => {
  const entries = shallowRef<HistoryEntry[]>([]);
  const recentWorks = shallowRef<RecentWorkHistoryItem[]>([]);
  const loading = ref(false);
  const loaded = ref(false);
  let loadPromise: Promise<void> | null = null;
  let refreshTimer: ReturnType<typeof setTimeout> | null = null;

  const load = async (force = false): Promise<void> => {
    if (loaded.value && !force) return;
    if (loadPromise) return loadPromise;
    loading.value = true;
    loadPromise = (async () => {
      try {
        const [tracksRes, worksRes] = await Promise.allSettled([
          statsClient.getRecentTracksDetailed(RECENT_TRACKS_LIMIT),
          statsClient.getRecentWorks(RECENT_WORKS_LIMIT),
        ]);
        if (tracksRes.status === "fulfilled") {
          entries.value = tracksRes.value.map((item) => ({
            track: item.track,
            playedAt: item.playedAt,
            listenedMs: item.listenedMs,
            completed: item.completed,
          }));
        }
        if (worksRes.status === "fulfilled") {
          recentWorks.value = worksRes.value;
        }
        loaded.value = true;
      } finally {
        loading.value = false;
        loadPromise = null;
      }
    })();
    return loadPromise;
  };

  const refresh = (): Promise<void> => load(true);

  const scheduleRefresh = (): void => {
    if (refreshTimer) clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => {
      refreshTimer = null;
      void refresh().catch(() => {});
    }, REFRESH_DEBOUNCE_MS);
  };

  // Core 持有权威播放历史，前端仅维护即时内存投影并防抖回拉 Core 持久化数据
  const record = async (track: Track): Promise<void> => {
    if (!track?.id) return;
    const key = keyOf(track);
    const filtered = entries.value.filter((item) => keyOf(item.track) !== key);
    entries.value = [{ track, playedAt: Date.now() }, ...filtered].slice(0, MAX_PROJECTION_ENTRIES);
    scheduleRefresh();
  };

  const remove = (track: Track): void => {
    const key = keyOf(track);
    const next = entries.value.filter((entry) => keyOf(entry.track) !== key);
    if (next.length === entries.value.length) return;
    entries.value = next;
  };

  const clear = (): void => {
    if (refreshTimer) {
      clearTimeout(refreshTimer);
      refreshTimer = null;
    }
    entries.value = [];
    recentWorks.value = [];
    loaded.value = false;
  };

  const tracks = computed<Track[]>(() => entries.value.map((entry) => entry.track));

  return {
    entries,
    recentWorks,
    tracks,
    loading,
    loaded,
    load,
    refresh,
    record,
    add: record,
    remove,
    clear,
  };
});
