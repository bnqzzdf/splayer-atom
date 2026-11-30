import { useSettingsStore } from "@/stores/settings";
import { useStatusStore } from "@/stores/status";
import { formatTime } from "@/utils/time";
import type { TimeFormat } from "@/types/settings";

type TimeDisplayType = "current" | "total" | "remaining";

const timeFormatConfig: Record<TimeFormat, [TimeDisplayType, TimeDisplayType]> = {
  "current-total": ["current", "total"],
  "remaining-total": ["remaining", "total"],
  "current-remaining": ["current", "remaining"],
};

const timeFormats = Object.keys(timeFormatConfig) as TimeFormat[];

export const useTimeFormat = () => {
  const statusStore = useStatusStore();
  const settingsStore = useSettingsStore();

  const useTimeDisplay = (index: 0 | 1) =>
    computed(() => {
      const display = timeFormatConfig[settingsStore.player.timeFormat][index];
      switch (display) {
        case "current":
          return formatTime(statusStore.position);
        case "total":
          return formatTime(statusStore.duration);
        case "remaining":
          return "-" + formatTime(statusStore.duration - statusStore.position);
        default:
          return "";
      }
    });

  const toggleTimeFormat = () => {
    const currentIndex = timeFormats.indexOf(settingsStore.player.timeFormat);
    settingsStore.player.timeFormat = timeFormats[(currentIndex + 1) % timeFormats.length];
  };

  return {
    timeDisplay: [useTimeDisplay(0), useTimeDisplay(1)] as const,
    toggleTimeFormat,
  };
};
