import type { PlayStatsSummary } from "@shared/types/stats";
import { useUserStore } from "@/stores/user";
import { useHistoryStore } from "@/stores/history";
import { statsClient } from "@/core/statsClient";

export interface HeaderStat {
  value: string;
  unit: string;
  label: string;
}

interface SubtitlePick {
  key: string;
  days?: number;
  count?: number;
  durationMs?: number;
}

const PLAIN_KEYS = ["home.subtitle.plain1", "home.subtitle.plain2", "home.subtitle.plain3"];

const pickRandom = <T>(list: T[]): T => list[Math.floor(Math.random() * list.length)];

export const useHomeHeader = () => {
  const { t } = useI18n();
  const user = useUserStore();
  const history = useHistoryStore();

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

  const greetingTitle = computed(() => {
    const greeting = t(greetingKey.value);
    const name = user.profile?.nickname;
    return name ? t("home.greetingLine", { greeting, name }) : greeting;
  });

  const stats = ref<PlayStatsSummary | null>(null);

  const headerStats = computed<HeaderStat[]>(() => {
    const data = stats.value;
    return [
      {
        value: data ? (data.weekListenedMs / 3600000).toFixed(1) : "0",
        unit: t("home.stats.unitHour"),
        label: t("home.stats.weekDuration"),
      },
      {
        value: String(data?.weekFavoriteAdds ?? 0),
        unit: t("home.stats.unitSong"),
        label: t("home.stats.newFavorites"),
      },
      {
        value: String(data?.streakDays ?? 0),
        unit: t("home.stats.unitDay"),
        label: t("home.stats.listenStreak"),
      },
    ];
  });

  const buildSubtitles = (): SubtitlePick[] => {
    const pool: SubtitlePick[] = PLAIN_KEYS.map((key) => ({ key }));
    const data = stats.value;
    if (data) {
      if (data.streakDays >= 2) {
        pool.push({ key: "home.subtitle.streak", days: data.streakDays });
      }
      if (data.weekListenedMs > 0) {
        pool.push({ key: "home.subtitle.weekListened", durationMs: data.weekListenedMs });
        const diff = data.weekListenedMs - data.lastWeekListenedMs;
        if (data.lastWeekListenedMs > 0 && Math.abs(diff) >= 60000) {
          pool.push({
            key: diff > 0 ? "home.subtitle.weekMore" : "home.subtitle.weekLess",
            durationMs: Math.abs(diff),
          });
        }
      }
      if (data.weekFavoriteAdds > 0) {
        pool.push({ key: "home.subtitle.favorites", count: data.weekFavoriteAdds });
      }
    }
    const recentCount = history.tracks.length;
    if (recentCount > 0) {
      pool.push({ key: "home.subtitle.recent", count: recentCount });
    }
    return pool;
  };

  const subtitlePick = ref<SubtitlePick>({ key: pickRandom(PLAIN_KEYS) });

  const greetingSub = computed(() => {
    const pick = subtitlePick.value;
    const params: Record<string, string | number> = {};
    if (pick.days !== undefined) params.days = pick.days;
    if (pick.count !== undefined) params.count = pick.count;
    if (pick.durationMs !== undefined) params.duration = formatHm(pick.durationMs);
    return t(pick.key, params);
  });

  const load = async (): Promise<void> => {
    await history.load();
    try {
      stats.value = await statsClient.getStatsSummary();
    } catch (error) {
      console.warn("[home] getStatsSummary failed:", error);
    }
    subtitlePick.value = pickRandom(buildSubtitles());
  };

  return { greetingTitle, greetingSub, headerStats, load };
};
