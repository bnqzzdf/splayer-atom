
import type { LyricLine, LyricWord } from "@shared/types/lyrics";

const PROP_RE = /^\[(\d)\]/;

const WORD_RE = /([^(]+)\((\d+),(\d+)\)/g;

const parseProperty = (code: number): { isBG: boolean; isDuet: boolean } => {
  switch (code) {
    case 2:
    case 5:
      return { isBG: false, isDuet: true };
    case 6:
    case 7:
      return { isBG: true, isDuet: false };
    case 8:
      return { isBG: true, isDuet: true };
    default:
      return { isBG: false, isDuet: false };
  }
};

export const parseLyS = (text: string): LyricLine[] => {
  const lines: LyricLine[] = [];

  for (const raw of text.split("\n")) {
    const trimmed = raw.trim();
    if (!trimmed) continue;

    const propMatch = PROP_RE.exec(trimmed);
    if (!propMatch) continue;

    const { isBG, isDuet } = parseProperty(parseInt(propMatch[1]));
    const rest = trimmed.slice(propMatch[0].length);

    WORD_RE.lastIndex = 0;
    const words: LyricWord[] = [];
    let match: RegExpExecArray | null;
    while ((match = WORD_RE.exec(rest)) !== null) {
      const wordStart = parseInt(match[2]);
      const wordDur = parseInt(match[3]);
      words.push({
        word: match[1],
        startTime: wordStart,
        endTime: wordStart + wordDur,
      });
    }

    if (words.length === 0) continue;

    lines.push({
      words,
      translatedLyric: "",
      romanLyric: "",
      startTime: words[0].startTime,
      endTime: words[words.length - 1].endTime,
      isBG,
      isDuet,
    });
  }

  return lines;
};
