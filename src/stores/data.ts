import localforage from "localforage";
import type { Track } from "@shared/types/player";
import type { Platform, PlatformProfile } from "@shared/types/platform";
import { fetchDailySongs } from "@/apis/recommend/netease";
import { useUserStore } from "@/stores/user";

const MAX_SEARCH_HISTORY = 20;
const MAX_DAILY_ARCHIVE = 14;

const cacheDb = localforage.createInstance({ name: "splayer", storeName: "data-cache" });

const DAILY_REFRESH_HOUR = 6;

const todayKey = (): string =>
  new Date(Date.now() - DAILY_REFRESH_HOUR * 3600 * 1000).toDateString();

export interface DailyRecommendEntry {
  date: string;
  tracks: Track[];
}

export const useDataStore = defineStore(
  "data",
  () => {
    const searchHistory = ref<string[]>([]);

    const addSearchHistory = (keyword: string): void => {
      const word = keyword.trim();
      if (!word) return;
      const next = [word, ...searchHistory.value.filter((existing) => existing !== word)];
      if (next.length > MAX_SEARCH_HISTORY) next.length = MAX_SEARCH_HISTORY;
      searchHistory.value = next;
    };

    const removeSearchHistory = (keyword: string): void => {
      searchHistory.value = searchHistory.value.filter((existing) => existing !== keyword);
    };

    const clearSearchHistory = (): void => {
      searchHistory.value = [];
    };

    const user = useUserStore();

    let dailyArchive: DailyRecommendEntry[] = [];
    let dailyArchiveUserId: number | null = null;
    const dailyRecommend = shallowRef<Track[]>([]);
    const dailyHistory = shallowRef<DailyRecommendEntry[]>([]);
    let dailyRecommendLoading: Promise<Track[]> | null = null;

    const syncDaily = (): void => {
      const head = dailyArchive[0];
      const todayReady = head?.date === todayKey();
      dailyRecommend.value = todayReady ? (head?.tracks ?? []) : [];
      dailyHistory.value = todayReady ? dailyArchive.slice(1) : dailyArchive;
    };

    const ensureDailyRecommend = async (force = false): Promise<Track[]> => {
      const uid = user.profile?.userId ?? null;
      if (uid == null) return [];
      if (dailyArchiveUserId !== uid) {
        dailyArchive = [];
        dailyArchiveUserId = uid;
        dailyRecommend.value = [];
        dailyHistory.value = [];
      }
      const cacheKey = `daily-recommend-archive:${uid}`;
      const head = dailyArchive[0];
      if (!force && head?.date === todayKey() && head.tracks.length > 0) {
        return dailyRecommend.value;
      }
      if (dailyRecommendLoading) return dailyRecommendLoading;
      dailyRecommendLoading = (async () => {
        try {
          if (dailyArchive.length === 0) {
            const cached = await cacheDb.getItem<DailyRecommendEntry[]>(cacheKey).catch(() => null);
            if (cached?.length) {
              dailyArchive = cached;
              syncDaily();
            }
          }
          const cachedHead = dailyArchive[0];
          if (!force && cachedHead?.date === todayKey() && cachedHead.tracks.length > 0) {
            return dailyRecommend.value;
          }
          const tracks = await fetchDailySongs();
          if (tracks.length > 0) {
            const rest =
              dailyArchive[0]?.date === todayKey() ? dailyArchive.slice(1) : dailyArchive;
            dailyArchive = [{ date: todayKey(), tracks }, ...rest].slice(0, MAX_DAILY_ARCHIVE);
            syncDaily();
            cacheDb.setItem(cacheKey, dailyArchive).catch(() => {});
          }
          return dailyRecommend.value;
        } catch (error) {
          console.warn("[data] daily recommend failed:", error);
          return dailyRecommend.value;
        } finally {
          dailyRecommendLoading = null;
        }
      })();
      return dailyRecommendLoading;
    };

    const platformProfiles = ref<Partial<Record<Platform, PlatformProfile>>>({});

    const getPlatformProfile = (platform: Platform): PlatformProfile | null =>
      platformProfiles.value[platform] ?? null;

    const setPlatformProfile = (platform: Platform, profile: PlatformProfile | null): void => {
      const next = { ...platformProfiles.value };
      if (profile) {
        next[platform] = profile;
      } else {
        delete next[platform];
      }
      platformProfiles.value = next;
    };

    const clearPlatformProfile = (platform: Platform): void => {
      setPlatformProfile(platform, null);
    };

    return {
      searchHistory,
      addSearchHistory,
      removeSearchHistory,
      clearSearchHistory,
      dailyRecommend,
      dailyHistory,
      ensureDailyRecommend,
      platformProfiles,
      getPlatformProfile,
      setPlatformProfile,
      clearPlatformProfile,
    };
  },
  {
    persist: {
      storage: localStorage,
      pick: ["searchHistory", "platformProfiles"],
    },
  },
);
