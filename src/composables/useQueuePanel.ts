import type { Ref } from "vue";
import { useI18n } from "vue-i18n";
import type { Track } from "@shared/types/player";
import type { SVirtualListExposed } from "@/components/ui/SVirtualList.vue";
import { useStatusStore } from "@/stores/status";
import { useMediaStore } from "@/stores/media";
import { useThemeStore } from "@/stores/theme";
import { clearQueue, queue, queueLength } from "@/stores/queue";
import { useTrackMenu } from "@/composables/useTrackMenu";
import * as player from "@/core/player";

export interface UseQueuePanelOptions {
  listRef: Ref<SVirtualListExposed | null>;
}

export const useQueuePanel = (options: UseQueuePanelOptions) => {
  const { t } = useI18n();
  const statusStore = useStatusStore();
  const mediaStore = useMediaStore();
  const menuTrack = shallowRef<Track | null>(null);
  const { openContainingFolder: openMenuTrackContainingFolder } = useTrackMenu(menuTrack, {
    hidePlayActions: true,
  });

  const formatArtists = (artists: Track["artists"]): string => {
    if (!artists?.length) return t("playlist.unknownArtist");
    return artists.map((ar) => ar.name).join(" / ");
  };

  const playAt = async (index: number): Promise<void> => {
    await player.playAtIndex(index);
  };

  const removeAt = (index: number): void => {
    player.removeFromQueue(index);
  };

  const openContainingFolder = async (track: Track): Promise<boolean> => {
    menuTrack.value = track;
    return openMenuTrackContainingFolder();
  };

  const clearConfirmOpen = ref(false);

  const clearAll = (): void => {
    if (queueLength.value === 0) return;
    player.stop();
    statusStore.playIndex = -1;
    clearQueue();
    mediaStore.clear();
    useThemeStore().coverColor = null;
    clearConfirmOpen.value = false;
  };

  const scrollToCurrent = (): void => {
    if (statusStore.playIndex >= 0) {
      options.listRef.value?.scrollToIndex(statusStore.playIndex);
    }
  };

  const upcomingDuration = computed(() => {
    const list = queue.value;
    let total = 0;
    for (let i = Math.max(0, statusStore.playIndex + 1); i < list.length; i++) {
      total += list[i].duration;
    }
    return total;
  });

  const remainingDuration = computed(() => {
    const current = queue.value[statusStore.playIndex];
    if (!current) return upcomingDuration.value;
    const total = statusStore.duration > 0 ? statusStore.duration : current.duration;
    return upcomingDuration.value + Math.max(0, total - statusStore.position);
  });

  return {
    statusStore,
    queue,
    queueLength,
    remainingDuration,
    formatArtists,
    playAt,
    removeAt,
    openContainingFolder,
    clearConfirmOpen,
    clearAll,
    scrollToCurrent,
  };
};
