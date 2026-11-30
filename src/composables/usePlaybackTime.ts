import { getCurrentTime, getDuration, isPlaying } from "@/services/playback";

export const usePlaybackTime = (
  onTick: (currentMs: number, durationMs: number, playing: boolean) => void,
): { start: () => void; stop: () => void } => {
  let rafId: number | null = null;

  const tick = (): void => {
    onTick(Math.round(getCurrentTime()), Math.round(getDuration()), isPlaying());
    rafId = requestAnimationFrame(tick);
  };

  const start = (): void => {
    if (rafId !== null) return;
    rafId = requestAnimationFrame(tick);
  };

  const stop = (): void => {
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
  };

  onUnmounted(stop);

  return { start, stop };
};
