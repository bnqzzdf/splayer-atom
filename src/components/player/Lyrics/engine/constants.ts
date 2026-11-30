
import type { SpringParams } from "./spring";

export const DEFAULTS = {
  scrollResetDelay: 5000,
  minInterludeGap: 4000,
  breatheCycleTarget: 1500,
  alphaAttackSpeed: 50,
  alphaReleaseSpeed: 7,
  inactiveAlpha: 0.2,
  alignPosition: 0.35,
  wordFadeWidth: 0.5,
  hidePassedLines: false,
  enableBlur: false,
  enableWordHighlight: true,
  enableFloatAnimation: false,
  enableEmphasizeEffect: false,
  showTranslation: true,
  showRomanization: true,
};

export interface RendererConfig {
  alignPosition: number;
  playing: boolean;
  springConfig: Partial<SpringParams>;
  wordFadeWidth: number;
  scrollResetDelay: number;
  minInterludeGap: number;
  breatheCycleTarget: number;
  alphaAttackSpeed: number;
  alphaReleaseSpeed: number;
  inactiveAlpha: number;
  hidePassedLines: boolean;
  enableBlur: boolean;
  enableWordHighlight: boolean;
  enableFloatAnimation: boolean;
  enableEmphasizeEffect: boolean;
  showTranslation: boolean;
  showRomanization: boolean;
  onLineClick?: (timeMs: number) => void;
}
