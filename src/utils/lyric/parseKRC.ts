
import type { LyricLine, LyricWord } from "@shared/types/lyrics";
import { parseTime } from "./timestamp";
import { detectBackgroundLine } from "./bg";

const LINE_HEADER_RE = /^\[(\d+):(\d+)[.:](\d{1,3})\]/;

const WORD_RE = /<(\d+),(\d+)>([^<]*)/g;

export const parseKRC = (text: string, detectBackground = true): LyricLine[] => {
  const lines: LyricLine[] = [];

  for (const raw of text.split("\n")) {
    const trimmed = raw.trim();
    if (!trimmed) continue;

    const header = LINE_HEADER_RE.exec(trimmed);
    if (!header) continue;

    const lineStart = parseTime(header[1], header[2], header[3], false);
    const rest = trimmed.slice(header[0].length);

    WORD_RE.lastIndex = 0;
    const words: LyricWord[] = [];
    let match: RegExpExecArray | null;
    let lastEnd = lineStart;
    while ((match = WORD_RE.exec(rest)) !== null) {
      const word = match[3];
      if (!word) continue;
      const offset = parseInt(match[1], 10);
      const dur = parseInt(match[2], 10);
      const start = lineStart + offset;
      const end = start + dur;
      words.push({ word, startTime: start, endTime: end });
      lastEnd = Math.max(lastEnd, end);
    }

    if (words.length === 0) continue;

    lines.push({
      words,
      translatedLyric: "",
      romanLyric: "",
      startTime: lineStart,
      endTime: lastEnd,
      isBG: detectBackgroundLine(words, detectBackground),
      isDuet: false,
    });
  }

  return lines;
};
