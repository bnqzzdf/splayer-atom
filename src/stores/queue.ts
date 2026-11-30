import { sessionClient } from "@/core/sessionClient";
import type { PlaybackQueueItem, PlaybackSessionSnapshot, Track } from "@shared/types/player";

export const queueEntries = shallowRef<PlaybackQueueItem[]>([]);

export const queue = computed<Track[]>(() => queueEntries.value.map((item) => item.track));

export const originalQueue = shallowRef<PlaybackQueueItem[] | null>(null);

export const queueLength = computed(() => queue.value.length);

export const applySession = (session: PlaybackSessionSnapshot): void => {
  queueEntries.value = session.queue.map((item) => ({ ...item, track: { ...item.track } }));
  originalQueue.value = session.originalQueue
    ? session.originalQueue.map((item) => ({ ...item, track: { ...item.track } }))
    : null;
};

export const restoreQueue = async (): Promise<PlaybackSessionSnapshot | null> => {
  try {
    const current = await sessionClient.getSession();
    if (!current.success || !current.data) return null;
    applySession(current.data);
    return current.data;
  } catch (error) {
    console.error("[queue] 恢复权威队列失败:", error);
    return null;
  }
};

export const getTrack = (index: number): Track | null => getQueueItem(index)?.track ?? null;

export const getQueueItem = (index: number): PlaybackQueueItem | null =>
  index >= 0 && index < queueEntries.value.length ? queueEntries.value[index] : null;

export const findTrackIndex = (trackId: string): number =>
  queueEntries.value.findIndex((item) => item.track.id === trackId);

export const clearQueue = (): void => {
  void sessionClient
    .clearSessionQueue(true)
    .then((result) => {
      if (!result.success) console.error("[queue] 清空权威队列失败:", result.error);
      else if (result.data) applySession(result.data);
      else console.error("[queue] 清空权威队列失败: 缺少会话快照");
    })
    .catch((error) => console.error("[queue] 清空权威队列失败:", error));
};

export const removeServerTracks = (serverId: string): void => {
  void sessionClient
    .removeSessionServerTracks(serverId)
    .then((result) => {
      if (!result.success) console.error("[queue] 移除流媒体服务器队列失败:", result.error);
      else if (result.data) applySession(result.data);
      else console.error("[queue] 移除流媒体服务器队列失败: 缺少会话快照");
    })
    .catch((error) => console.error("[queue] 移除流媒体服务器队列失败:", error));
};
