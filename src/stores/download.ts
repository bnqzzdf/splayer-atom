
import type { DownloadTask, DownloadProgress, DownloadStatus } from "@shared/types/download";
import { subscribeCoreControlEvent } from "@/core/controlEventClient";
import { downloadClient } from "@/core/downloadClient";

export const useDownloadStore = defineStore("download", () => {
  const isActive = (status: DownloadStatus): boolean =>
    status === "queued" || status === "downloading";

  const compareActive = (a: DownloadTask, b: DownloadTask): number => {
    if (a.status !== b.status) return a.status === "downloading" ? -1 : 1;
    return a.createdAt - b.createdAt;
  };

  const compareHistory = (a: DownloadTask, b: DownloadTask): number =>
    (b.finishedAt ?? b.createdAt) - (a.finishedAt ?? a.createdAt);

  const activeTasks = shallowRef<DownloadTask[]>([]);
  const historyTasks = shallowRef<DownloadTask[]>([]);
  const initialized = ref(false);
  let initPromise: Promise<void> | null = null;
  const unsubscribers: Array<() => void> = [];

  const activeCount = computed(() => activeTasks.value.length);

  const applyTask = (task: DownloadTask): void => {
    const active = activeTasks.value.filter((item) => item.taskId !== task.taskId);
    const history = historyTasks.value.filter((item) => item.taskId !== task.taskId);
    if (isActive(task.status)) {
      activeTasks.value = [...active, task].sort(compareActive);
      historyTasks.value = history;
      return;
    }
    activeTasks.value = active;
    historyTasks.value = [task, ...history].sort(compareHistory);
  };

  const applyProgress = (data: DownloadProgress): void => {
    const idx = activeTasks.value.findIndex((item) => item.taskId === data.taskId);
    if (idx === -1) return;
    const next = activeTasks.value.slice();
    next[idx] = { ...next[idx], received: data.received, total: data.total };
    activeTasks.value = next;
  };

  const init = (): Promise<void> => {
    if (initialized.value) return Promise.resolve();
    if (initPromise) return initPromise;
    initPromise = (async () => {
      try {
        const tasks = await downloadClient.list();
        activeTasks.value = tasks.filter((task) => isActive(task.status)).sort(compareActive);
        historyTasks.value = tasks.filter((task) => !isActive(task.status)).sort(compareHistory);
        if (unsubscribers.length === 0) {
          unsubscribers.push(subscribeCoreControlEvent("downloadState", applyTask));
          unsubscribers.push(subscribeCoreControlEvent("downloadProgress", applyProgress));
        }
        initialized.value = true;
      } finally {
        initPromise = null;
      }
    })();
    return initPromise;
  };

  const cancel = (taskId: string): void => {
    void downloadClient.cancel(taskId).catch(() => {});
  };

  const remove = (taskId: string): void => {
    activeTasks.value = activeTasks.value.filter((item) => item.taskId !== taskId);
    historyTasks.value = historyTasks.value.filter((item) => item.taskId !== taskId);
    void downloadClient.remove(taskId).catch(() => {});
  };

  const clearFinished = (): void => {
    historyTasks.value = [];
    void downloadClient.clearFinished().catch(() => {});
  };

  onScopeDispose(() => {
    for (const off of unsubscribers) off();
    unsubscribers.length = 0;
    initialized.value = false;
  });

  return { activeTasks, historyTasks, activeCount, init, cancel, remove, clearFinished };
});
