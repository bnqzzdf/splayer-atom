
import type {
  PlaybackAutoCloseSnapshot,
  PlaybackAutoCloseWaitMode,
} from "@shared/types/player";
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

export const resolveWaitMode = (
  snapshot?: Pick<PlaybackAutoCloseSnapshot, "waitMode" | "waitSongEnd">,
): PlaybackAutoCloseWaitMode => {
  if (!snapshot) return "none";
  if (snapshot.waitMode === "none" || snapshot.waitMode === "track" || snapshot.waitMode === "work") {
    return snapshot.waitMode;
  }
  return snapshot.waitSongEnd ? "track" : "none";
};

export const applySnapshot = (snapshot?: PlaybackAutoCloseSnapshot): void => {
  const autoClose = useStatusStore().autoClose;
  if (!snapshot) {
    autoClose.enable = false;
    autoClose.endTime = 0;
    autoClose.remainTime = 0;
    autoClose.waitSongEnd = false;
    autoClose.waitMode = "none";
    autoClose.pendingStopOnEnd = false;
    stopTick();
    return;
  }
  const waitMode = resolveWaitMode(snapshot);
  autoClose.enable = snapshot.enabled;
  autoClose.duration = snapshot.duration;
  autoClose.endTime = snapshot.endTime;
  autoClose.waitSongEnd = waitMode !== "none";
  autoClose.waitMode = waitMode;
  autoClose.pendingStopOnEnd = snapshot.pendingStopOnEnd;
  autoClose.remainTime = snapshot.enabled
    ? Math.max(0, Math.ceil((snapshot.endTime - Date.now()) / 1000))
    : 0;
  if (snapshot.enabled) startTick();
  else stopTick();
};

export const start = (
  durationMin: number,
  waitModeOrSongEnd: boolean | PlaybackAutoCloseWaitMode,
): void => {
  const duration = Math.max(1, Math.round(durationMin));
  const waitMode: PlaybackAutoCloseWaitMode =
    typeof waitModeOrSongEnd === "boolean"
      ? waitModeOrSongEnd
        ? "track"
        : "none"
      : waitModeOrSongEnd;
  const waitSongEnd = waitMode !== "none";
  void sessionClient.setSessionAutoClose(duration, waitSongEnd, waitMode).then((result) => {
    if (result.success && result.data) applySnapshot(result.data.autoClose);
  });
};

export const cancel = (): void => {
  void sessionClient.cancelSessionAutoClose().then((result) => {
    if (result.success && result.data) applySnapshot(result.data.autoClose);
  });
};
