
import type { LyricLine } from "@shared/types/lyrics";
import { buildWordSpans, type WordMeasurement, type WordAnimTarget } from "./word-builder";

export interface LineBuildOptions {
  enableEmphasizeEffect: boolean;
  showTranslation: boolean;
  showRomanization: boolean;
}

export interface LineBuildResult {
  lineElements: HTMLDivElement[];
  wordMeasurements: WordMeasurement[][];
  lineAnimTargets: WordAnimTarget[][];
  isBgAbove: boolean[];
  fragment: DocumentFragment;
}

export const buildLineElements = (
  lines: LyricLine[],
  options: LineBuildOptions,
): LineBuildResult => {
  const lineCount = lines.length;
  const lineElements: HTMLDivElement[] = new Array(lineCount);
  const wordMeasurements: WordMeasurement[][] = new Array(lineCount);
  const lineAnimTargets: WordAnimTarget[][] = new Array(lineCount);
  const isBgAbove: boolean[] = new Array(lineCount).fill(false);

  const hasMultiWordLine = lines.some((line) => line.words.length > 1);

  for (let i = 1; i < lineCount; i++) {
    const bg = lines[i];
    const main = lines[i - 1];
    if (!bg.isBG || main.isBG) continue;
    const bgStart = bg.words[0]?.startTime ?? bg.startTime;
    const mainStart = main.words[0]?.startTime ?? main.startTime;
    isBgAbove[i] = bgStart < mainStart;
  }

  const fragment = document.createDocumentFragment();
  for (let i = 0; i < lineCount; i++) {
    const line = lines[i];
    const lineEl = document.createElement("div");
    lineEl.className = "lp-line" + (line.isDuet ? " duet" : "") + (line.isBG ? " bg" : "");
    const mainDiv = document.createElement("div");
    mainDiv.className = "lp-main";

    if (line.language) mainDiv.lang = line.language;

    const isStatic = line.words.length === 0 || (line.words.length === 1 && !hasMultiWordLine);

    if (isStatic) {
      mainDiv.appendChild(document.createTextNode(line.words.map((w) => w.word).join("")));
      mainDiv.style.setProperty(
        "mask-image",
        "linear-gradient(rgba(0,0,0,var(--ba)),rgba(0,0,0,var(--ba)))",
      );
      wordMeasurements[i] = [];
      lineAnimTargets[i] = [];
    } else {
      const result = buildWordSpans(line.words, mainDiv, options.enableEmphasizeEffect);
      wordMeasurements[i] = result.measurements;
      lineAnimTargets[i] = result.animTargets;
    }

    const contentDiv = document.createElement("div");
    contentDiv.className = "lp-content";
    contentDiv.appendChild(mainDiv);

    if (options.showTranslation && line.translatedLyric) {
      const subDiv = document.createElement("div");
      subDiv.className = "lp-sub";
      subDiv.textContent = line.translatedLyric;
      contentDiv.appendChild(subDiv);
    }
    if (options.showRomanization && line.romanLyric) {
      const subDiv = document.createElement("div");
      subDiv.className = "lp-sub";
      subDiv.textContent = line.romanLyric;
      contentDiv.appendChild(subDiv);
    }

    lineEl.appendChild(contentDiv);
    lineElements[i] = lineEl;
    fragment.appendChild(lineEl);
  }

  return { lineElements, wordMeasurements, lineAnimTargets, isBgAbove, fragment };
};
