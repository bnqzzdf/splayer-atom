import type { LyricLine } from "@shared/types/lyrics";

const findNextMain = (lines: LyricLine[], from: number): number => {
  for (let idx = from + 1; idx < lines.length; idx++) {
    if (!lines[idx].isBG) return idx;
  }
  return -1;
};

export const normalizeLyricLines = (lines: LyricLine[]): void => {
  for (const line of lines) {
    for (const word of line.words) {
      word.word = word.word.replace(/\s+/g, " ");
    }
  }

  for (const line of lines) {
    const words = line.words;
    if (
      words.length === 1 &&
      words[0].startTime === 0 &&
      words[0].endTime === 0 &&
      (line.startTime !== 0 || line.endTime !== 0)
    ) {
      words[0].startTime = line.startTime;
      words[0].endTime = line.endTime;
    } else if (words.length > 0) {
      line.startTime = words[0].startTime;
      line.endTime = words[words.length - 1].endTime;
    }
  }

  let consecutiveBg = 0;
  for (const line of lines) {
    if (line.isBG) {
      if (++consecutiveBg > 1) line.isBG = false;
    } else {
      consecutiveBg = 0;
    }
  }

  for (let lineIdx = lines.length - 1; lineIdx >= 0; lineIdx--) {
    const line = lines[lineIdx];
    if (line.isBG) continue;

    const bg = lines[lineIdx + 1];
    if (!bg?.isBG) continue;

    const allWords = [...line.words, ...bg.words].filter((word) => word.word.trim().length > 0);
    if (allWords.length === 0) continue;

    let minStart = line.startTime;
    let maxEnd = line.endTime;
    for (const word of allWords) {
      if (word.startTime < minStart) minStart = word.startTime;
      if (word.endTime > maxEnd) maxEnd = word.endTime;
    }
    minStart = Math.min(minStart, bg.startTime);
    maxEnd = Math.max(maxEnd, bg.endTime);

    line.startTime = bg.startTime = minStart;
    line.endTime = bg.endTime = maxEnd;
  }

  for (let lineIdx = 0; lineIdx < lines.length - 1; lineIdx++) {
    const line = lines[lineIdx];
    if (line.isBG) continue;

    const nextIdx = findNextMain(lines, lineIdx);
    if (nextIdx === -1) continue;

    const nextLine = lines[nextIdx];
    const overlap = line.endTime - nextLine.startTime;
    if (overlap <= 0) continue;

    const nextDur = nextLine.endTime - nextLine.startTime;
    if (overlap > 100 && overlap > nextDur * 0.1) continue;

    line.endTime = nextLine.startTime;
    const attachedBg = lines[lineIdx + 1];
    if (attachedBg?.isBG) attachedBg.endTime = nextLine.startTime;
  }
};
