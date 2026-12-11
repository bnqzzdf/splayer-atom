import type { RecentTrack, TopTrack } from "@shared/types/stats";
import { statsClient } from "@/core/statsClient";

const MAX_ITEMS = 9;

export type HistoryTab = "recent" | "top";

export const useContinueListening = () => {
  const activeTab = ref<HistoryTab>("recent");
  const recentItems = shallowRef<RecentTrack[]>([]);
  const topItems = shallowRef<TopTrack[]>([]);
  const loading = ref(false);

  const load = async (): Promise<void> => {
    loading.value = true;
    try {
      const [recentResult, topResult] = await Promise.allSettled([
        statsClient.getRecentTracks(MAX_ITEMS),
        statsClient.getTopTracks(MAX_ITEMS),
      ]);
      if (recentResult.status === "fulfilled") {
        recentItems.value = recentResult.value;
      } else {
        console.warn("[home] getRecentTracks failed:", recentResult.reason);
      }
      if (topResult.status === "fulfilled") {
        topItems.value = topResult.value;
      } else {
        console.warn("[home] getTopTracks failed:", topResult.reason);
      }
    } finally {
      loading.value = false;
    }
  };

  return { activeTab, recentItems, topItems, loading, load };
};
