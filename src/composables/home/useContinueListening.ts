import type { RecentAlbum, RecentTrack, TopTrack } from "@shared/types/stats";
import { statsClient } from "@/core/statsClient";

const MAX_ALBUM_ITEMS = 6;
const MAX_TRACK_ITEMS = 9;

export type HistoryTab = "albums" | "recent" | "top";

export const useContinueListening = () => {
  const activeTab = ref<HistoryTab>("albums");
  const recentAlbums = shallowRef<RecentAlbum[]>([]);
  const recentItems = shallowRef<RecentTrack[]>([]);
  const topItems = shallowRef<TopTrack[]>([]);
  const loading = ref(false);

  const load = async (): Promise<void> => {
    loading.value = true;
    try {
      const [albumsResult, recentResult, topResult] = await Promise.allSettled([
        statsClient.getRecentAlbums(MAX_ALBUM_ITEMS),
        statsClient.getRecentTracks(MAX_TRACK_ITEMS),
        statsClient.getTopTracks(MAX_TRACK_ITEMS),
      ]);
      if (albumsResult.status === "fulfilled") {
        recentAlbums.value = albumsResult.value;
      } else {
        console.warn("[home] getRecentAlbums failed:", albumsResult.reason);
      }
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
      if (
        activeTab.value === "albums" &&
        recentAlbums.value.length === 0 &&
        recentItems.value.length > 0
      ) {
        activeTab.value = "recent";
      }
    } finally {
      loading.value = false;
    }
  };

  return { activeTab, recentAlbums, recentItems, topItems, loading, load };
};
