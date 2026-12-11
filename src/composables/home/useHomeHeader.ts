import type { LibraryStats, PlayStatsSummary } from "@shared/types/stats";
import { statsClient } from "@/core/statsClient";

export interface HeaderStat {
  value: string;
  unit: string;
  label: string;
  to: string;
}

export const useHomeHeader = () => {
  const { t } = useI18n();

  const formatHm = (ms: number): string => {
    const totalMin = Math.round(ms / 60000);
    const hours = Math.floor(totalMin / 60);
    const minutes = totalMin % 60;
    if (hours > 0 && minutes > 0) return t("home.duration.hm", { hours, minutes });
    if (hours > 0) return t("home.duration.hours", { hours });
    return t("home.duration.minutes", { minutes });
  };

  const greetingKey = computed(() => {
    const hour = new Date().getHours();
    if (hour < 6) return "home.greeting.dawn";
    if (hour < 12) return "home.greeting.morning";
    if (hour < 14) return "home.greeting.noon";
    if (hour < 18) return "home.greeting.afternoon";
    return "home.greeting.evening";
  });

  const greetingTitle = computed(() => t(greetingKey.value));

  const stats = ref<PlayStatsSummary | null>(null);
  const libraryStats = ref<LibraryStats | null>(null);

  const headerStats = computed<HeaderStat[]>(() => [
    {
      value: stats.value ? (stats.value.weekListenedMs / 3600000).toFixed(1) : "0",
      unit: t("home.stats.unitHour"),
      label: t("home.stats.weekDuration"),
      to: "/stats",
    },
    {
      value: String(stats.value?.streakDays ?? 0),
      unit: t("home.stats.unitDay"),
      label: t("home.stats.listenStreak"),
      to: "/stats",
    },
    {
      value: String(libraryStats.value?.trackCount ?? 0),
      unit: t("home.stats.unitSong"),
      label: t("home.stats.localTracks"),
      to: "/songs",
    },
  ]);

  const greetingSub = computed(() => {
    const play = stats.value;
    const lib = libraryStats.value;
    if (play && play.todayListenedMs >= 60_000) {
      const duration = formatHm(play.todayListenedMs);
      if (lib && lib.albumCount > 0) {
        return t("home.subtitle.todayWithLibrary", { duration, albums: lib.albumCount });
      }
      return t("home.subtitle.today", { duration });
    }
    if (play && play.weekListenedMs >= 60_000) {
      const duration = formatHm(play.weekListenedMs);
      if (play.streakDays >= 2) {
        return t("home.subtitle.weekWithStreak", { duration, days: play.streakDays });
      }
      return t("home.subtitle.weekListened", { duration });
    }
    if (lib && lib.trackCount > 0) {
      return t("home.subtitle.library", { albums: lib.albumCount, tracks: lib.trackCount });
    }
    return t("home.subtitle.plain");
  });

  const load = async (): Promise<void> => {
    const [summaryResult, libraryResult] = await Promise.allSettled([
      statsClient.getStatsSummary(),
      statsClient.getLibraryStats(),
    ]);
    if (summaryResult.status === "fulfilled") {
      stats.value = summaryResult.value;
    } else {
      console.warn("[home] getStatsSummary failed:", summaryResult.reason);
    }
    if (libraryResult.status === "fulfilled") {
      libraryStats.value = libraryResult.value;
    } else {
      console.warn("[home] getLibraryStats failed:", libraryResult.reason);
    }
  };

  return { greetingTitle, greetingSub, headerStats, load };
};
