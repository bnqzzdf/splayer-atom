
import { useStatusStore } from "@/stores/status";
import * as player from "@/core/player";

export const setA = (positionMs: number): void => {
  const { abLoop } = useStatusStore();
  abLoop.pointA = Math.max(0, Math.floor(positionMs));
  if (abLoop.pointB !== null && abLoop.pointB <= abLoop.pointA) {
    abLoop.enable = false;
  }
};

export const setB = (positionMs: number): void => {
  const { abLoop } = useStatusStore();
  abLoop.pointB = Math.max(0, Math.floor(positionMs));
  if (abLoop.pointA !== null && abLoop.pointB <= abLoop.pointA) {
    abLoop.enable = false;
  }
};

export const nudgeA = (deltaSec: number): void => {
  const { abLoop } = useStatusStore();
  if (abLoop.pointA === null) return;
  setA(abLoop.pointA + deltaSec * 1000);
};

export const nudgeB = (deltaSec: number): void => {
  const { abLoop } = useStatusStore();
  if (abLoop.pointB === null) return;
  setB(abLoop.pointB + deltaSec * 1000);
};

export const clearA = (): void => {
  const { abLoop } = useStatusStore();
  abLoop.pointA = null;
  abLoop.enable = false;
};

export const clearB = (): void => {
  const { abLoop } = useStatusStore();
  abLoop.pointB = null;
  abLoop.enable = false;
};

export const setEnabled = (on: boolean): void => {
  const { abLoop } = useStatusStore();
  if (on) {
    if (abLoop.pointA === null || abLoop.pointB === null) return;
    if (abLoop.pointB <= abLoop.pointA) return;
  }
  abLoop.enable = on;
};

export const reset = (): void => {
  const { abLoop } = useStatusStore();
  abLoop.enable = false;
  abLoop.pointA = null;
  abLoop.pointB = null;
};

export const checkLoop = (positionMs: number): void => {
  const { abLoop } = useStatusStore();
  if (!abLoop.enable) return;
  if (abLoop.pointA === null || abLoop.pointB === null) return;
  if (abLoop.pointB <= abLoop.pointA) return;
  if (positionMs >= abLoop.pointB) {
    player.seek(abLoop.pointA).catch(() => {});
  }
};
