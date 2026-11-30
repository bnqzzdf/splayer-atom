
import type { PlaybackAutoCloseSnapshot } from "@shared/types/player";
import { useStatusStore } from "@/stores/status";
import { sessionClient } from "@/core/sessionClient";

let tickHandle: ReturnType<typeof setInterval> | null = null;

const stopTick = (): void => {
  if (tickHandle !== null) clearInterval(tickHandle);
  tickHandle = null;
};

const tick = (): void => {
  const autoClose = useStatusStore().autoClose;
  if (!autoClose.enable) {
    stopTick();
    return;
  }
  autoClose.remainTime = Math.max(0, Math.ceil((autoClose.endTime - Date.now()) / 1000));
  if (autoClose.remainTime <= 0) stopTick();
};

const startTick = (): void => {
  stopTick();
  tick();
  if (useStatusStore().autoClose.enable && useStatusStore().autoClose.remainTime > 0) {
    tickHandle = setInterval(tick, 1000);
  }
};

export const applySnapshot = (snapshot?: PlaybackAutoCloseSnapshot): void => {
  const autoClose = useStatusStore().autoClose;
  if (!snapshot) {
    autoClose.enable = false;
    autoClose.endTime = 0;
    autoClose.remainTime = 0;
    autoClose.waitSongEnd = false;
    autoClose.pendingStopOnEnd = false;
    stopTick();
    return;
  }
  autoClose.enable = snapshot.enabled;
  autoClose.duration = snapshot.duration;
  autoClose.endTime = snapshot.endTime;
  autoClose.waitSongEnd = snapshot.waitSongEnd;
  autoClose.pendingStopOnEnd = snapshot.pendingStopOnEnd;
  autoClose.remainTime = snapshot.enabled
    ? Math.max(0, Math.ceil((snapshot.endTime - Date.now()) / 1000))
    : 0;
  if (snapshot.enabled) startTick();
  else stopTick();
};

export const start = (durationMin: number, waitSongEnd: boolean): void => {
  const duration = Math.max(1, Math.round(durationMin));
  void sessionClient.setSessionAutoClose(duration, waitSongEnd).then((result) => {
    if (result.success && result.data) applySnapshot(result.data.autoClose);
  });
};

export const cancel = (): void => {
  void sessionClient.cancelSessionAutoClose().then((result) => {
    if (result.success && result.data) applySnapshot(result.data.autoClose);
  });
};
