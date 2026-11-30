import { useSettingsStore } from "@/stores/settings";
import { useMediaStore } from "@/stores/media";
import { findLyricIndex, getLyricLineText } from "@shared/utils/lyric";
import { formatTime } from "@/utils/time";

export const useProgressLyric = () => {
  const settingsStore = useSettingsStore();
  const mediaStore = useMediaStore();

  const getLyricAtTime = (time: number): string | null => {
    const lyrics = mediaStore.parsedLyric;
    if (!lyrics.length) return null;

    const index = findLyricIndex(lyrics, time);
    if (index === -1) return null;

    const line = lyrics[index];
    const text = getLyricLineText(line) || line.translatedLyric || "";
    if (!text) return null;

    return text.length > 30 ? text.slice(0, 30) + "..." : text;
  };

  const formatTooltip = (time: number): string => {
    const timeStr = formatTime(time);
    if (!settingsStore.player.showProgressLyric) return timeStr;
    const lyric = getLyricAtTime(time);
    return lyric ? `${timeStr} / ${lyric}` : timeStr;
  };

  const snapToNearestLyric = (time: number): number => {
    if (!settingsStore.player.snapToLyric) return time;

    const lyrics = mediaStore.parsedLyric;
    if (!lyrics.length) return time;

    const currentIdx = findLyricIndex(lyrics, time);

    const nextIdx = currentIdx + 1;
    if (nextIdx < lyrics.length) {
      const nextLine = lyrics[nextIdx];
      if (nextLine.startTime - time <= 2500) {
        return nextLine.startTime;
      }
    }

    if (currentIdx !== -1) {
      const currentLine = lyrics[currentIdx];
      const offset = time - currentLine.startTime;
      if (offset <= 10000) {
        return currentLine.startTime;
      }
    }

    return time;
  };

  return {
    formatTooltip,
    snapToNearestLyric,
  };
};
