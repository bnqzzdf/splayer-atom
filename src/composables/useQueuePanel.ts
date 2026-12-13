import type { Ref } from "vue";
import { useI18n } from "vue-i18n";
import type { PlaybackQueueItem, Track } from "@shared/types/player";
import type { SVirtualListExposed } from "@/components/ui/SVirtualList.vue";
import { useStatusStore } from "@/stores/status";
import { useMediaStore } from "@/stores/media";
import { useThemeStore } from "@/stores/theme";
import { clearQueue, queue, queueEntries, queueLength } from "@/stores/queue";
import { useTrackMenu } from "@/composables/useTrackMenu";
import * as player from "@/core/player";

export interface UseQueuePanelOptions {
  listRef: Ref<SVirtualListExposed | null>;
}

export interface QueueWorkBlockInfo {
  blockIndex: number;
  startIndex: number;
  endIndex: number;
  blockKey: string | null;
  actionGroupId: string | null;
  isWorkGroup: boolean;
  items: PlaybackQueueItem[];
}

export type QueueDisplayRow =
  | {
      kind: "work-header";
      key: string;
      blockIndex: number;
      blockCount: number;
      actionGroupId: string;
      startIndex: number;
      endIndex: number;
      composer?: string;
      title: string;
      movementCount: number;
      totalDuration: number;
      remainingDuration: number;
      active: boolean;
      cover?: string;
    }
  | {
      kind: "track";
      key: string;
      blockIndex: number;
      blockCount: number;
      queueIndex: number;
      track: Track;
      inWorkGroup: boolean;
      movementNumber?: number;
      movementTitle?: string;
      actionGroupId?: string;
    };

export const queueItemBlockKey = (item: PlaybackQueueItem): string | null => {
  const groupId = item.groupId?.trim();
  if (groupId) return `group:${groupId}`;
  const workId = (item.workId ?? item.track.workId)?.trim();
  if (!workId) return null;
  const albumKey = (item.track.album?.id ?? item.track.album?.name ?? "").trim().toLowerCase();
  const disc = item.track.disc ?? 1;
  return `work:${albumKey}:${disc}:${workId}`;
};

export const queueItemActionGroupId = (item: PlaybackQueueItem): string | null => {
  const groupId = item.groupId?.trim();
  if (groupId) return groupId;
  return queueItemBlockKey(item);
};

export const partitionQueueBlocks = (
  entries: readonly PlaybackQueueItem[],
): QueueWorkBlockInfo[] => {
  const raw: Array<{
    startIndex: number;
    endIndex: number;
    blockKey: string | null;
    actionGroupId: string | null;
    items: PlaybackQueueItem[];
  }> = [];
  for (let i = 0; i < entries.length; i++) {
    const item = entries[i];
    const blockKey = queueItemBlockKey(item);
    const prev = raw[raw.length - 1];
    if (prev && blockKey !== null && prev.blockKey === blockKey) {
      prev.endIndex = i;
      prev.items.push(item);
    } else {
      raw.push({
        startIndex: i,
        endIndex: i,
        blockKey,
        actionGroupId: queueItemActionGroupId(item),
        items: [item],
      });
    }
  }
  return raw.map((block, blockIndex) => ({
    ...block,
    blockIndex,
    isWorkGroup: block.blockKey !== null && block.items.length > 1,
  }));
};

export const buildQueueDisplayRows = (
  entries: readonly PlaybackQueueItem[],
  activeIndex: number,
  activePositionMs = 0,
): { blocks: QueueWorkBlockInfo[]; rows: QueueDisplayRow[]; hasWorkGroups: boolean } => {
  const blocks = partitionQueueBlocks(entries);
  const blockCount = blocks.length;
  const rows: QueueDisplayRow[] = [];
  let hasWorkGroups = false;

  for (const block of blocks) {
    if (block.isWorkGroup && block.actionGroupId) {
      hasWorkGroups = true;
      const first = block.items[0];
      const title =
        first.groupTitle?.trim() ||
        first.track.workTitle?.trim() ||
        first.track.album?.name?.trim() ||
        first.track.title;
      const composer = block.items.find((item) => item.track.composer)?.track.composer;
      const cover = block.items.find((item) => item.track.cover)?.track.cover;
      const totalDuration = block.items.reduce((sum, item) => sum + (item.track.duration || 0), 0);
      const active = activeIndex >= block.startIndex && activeIndex <= block.endIndex;
      let remainingDuration = totalDuration;
      if (active) {
        remainingDuration = 0;
        for (let qIdx = activeIndex; qIdx <= block.endIndex; qIdx++) {
          const d = entries[qIdx]?.track.duration || 0;
          remainingDuration += qIdx === activeIndex ? Math.max(0, d - activePositionMs) : d;
        }
      }
      rows.push({
        kind: "work-header",
        key: `work-header:${block.actionGroupId}:${block.startIndex}`,
        blockIndex: block.blockIndex,
        blockCount,
        actionGroupId: block.actionGroupId,
        startIndex: block.startIndex,
        endIndex: block.endIndex,
        composer,
        title,
        movementCount: block.items.length,
        totalDuration,
        remainingDuration,
        active,
        cover,
      });
      block.items.forEach((item, offset) => {
        const queueIndex = block.startIndex + offset;
        rows.push({
          kind: "track",
          key: `track:${item.track.id}:${queueIndex}`,
          blockIndex: block.blockIndex,
          blockCount,
          queueIndex,
          track: item.track,
          inWorkGroup: true,
          movementNumber: item.track.movementNumber ?? offset + 1,
          movementTitle: item.track.movementTitle || item.track.title,
          actionGroupId: block.actionGroupId ?? undefined,
        });
      });
    } else {
      const item = block.items[0];
      rows.push({
        kind: "track",
        key: `track:${item.track.id}:${block.startIndex}`,
        blockIndex: block.blockIndex,
        blockCount,
        queueIndex: block.startIndex,
        track: item.track,
        inWorkGroup: false,
      });
    }
  }

  return { blocks, rows, hasWorkGroups };
};

export const computeBlockMoveTargetIndex = (
  dragged: Pick<QueueWorkBlockInfo, "startIndex" | "endIndex" | "isWorkGroup">,
  target: Pick<QueueWorkBlockInfo, "startIndex" | "endIndex">,
): number => {
  if (target.startIndex < dragged.startIndex) {
    return target.startIndex;
  }
  // Core moveQueueGroup 接收移除前边界索引，moveQueue 接收移除后目标索引
  return dragged.isWorkGroup ? target.endIndex + 1 : target.endIndex;
};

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

  const grouped = computed(() =>
    buildQueueDisplayRows(queueEntries.value, statusStore.playIndex, statusStore.position),
  );
  const blocks = computed(() => grouped.value.blocks);
  const rows = computed(() => grouped.value.rows);
  const hasWorkGroups = computed(() => grouped.value.hasWorkGroups);

  const activeRowIndex = computed(() => {
    if (statusStore.playIndex < 0) return -1;
    return rows.value.findIndex(
      (row) => row.kind === "track" && row.queueIndex === statusStore.playIndex,
    );
  });

  const playAt = async (index: number): Promise<void> => {
    await player.playAtIndex(index);
  };

  const playWorkFromStart = async (startIndex: number): Promise<void> => {
    await player.playAtIndex(startIndex);
  };

  const removeAt = (index: number): void => {
    void player.removeFromQueue(index);
  };

  const removeGroup = (groupId: string): void => {
    void player.removeQueueGroup(groupId);
  };

  const moveBlock = async (fromBlockIndex: number, toBlockIndex: number): Promise<void> => {
    if (fromBlockIndex === toBlockIndex) return;
    const list = blocks.value;
    const dragged = list[fromBlockIndex];
    const target = list[toBlockIndex];
    if (!dragged || !target) return;
    const toIndex = computeBlockMoveTargetIndex(dragged, target);
    if (dragged.isWorkGroup && dragged.actionGroupId) {
      await player.moveQueueGroup(dragged.actionGroupId, toIndex);
    } else {
      await player.moveQueueItem(dragged.startIndex, toIndex);
    }
  };

  const moveBlockByDelta = async (blockIndex: number, delta: -1 | 1): Promise<void> => {
    const nextIndex = blockIndex + delta;
    if (nextIndex < 0 || nextIndex >= blocks.value.length) return;
    await moveBlock(blockIndex, nextIndex);
  };

  const draggedBlockIndex = ref<number | null>(null);
  const dragOverBlockIndex = ref<number | null>(null);

  const onBlockDragStart = (blockIndex: number, event: DragEvent): void => {
    draggedBlockIndex.value = blockIndex;
    dragOverBlockIndex.value = null;
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData("text/plain", String(blockIndex));
    }
  };

  const onBlockDragOver = (blockIndex: number, event: DragEvent): void => {
    if (draggedBlockIndex.value === null || draggedBlockIndex.value === blockIndex) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
    dragOverBlockIndex.value = blockIndex;
  };

  const onBlockDrop = async (blockIndex: number, event: DragEvent): Promise<void> => {
    event.preventDefault();
    const from = draggedBlockIndex.value;
    draggedBlockIndex.value = null;
    dragOverBlockIndex.value = null;
    if (from === null || from === blockIndex) return;
    await moveBlock(from, blockIndex);
  };

  const onBlockDragEnd = (): void => {
    draggedBlockIndex.value = null;
    dragOverBlockIndex.value = null;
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
    if (activeRowIndex.value >= 0) {
      options.listRef.value?.scrollToIndex(activeRowIndex.value);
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
    queueEntries,
    queueLength,
    blocks,
    rows,
    hasWorkGroups,
    activeRowIndex,
    remainingDuration,
    formatArtists,
    playAt,
    playWorkFromStart,
    removeAt,
    removeGroup,
    moveBlock,
    moveBlockByDelta,
    draggedBlockIndex,
    dragOverBlockIndex,
    onBlockDragStart,
    onBlockDragOver,
    onBlockDrop,
    onBlockDragEnd,
    openContainingFolder,
    clearConfirmOpen,
    clearAll,
    scrollToCurrent,
  };
};
