
import type { LyricLine, LyricWord } from "@shared/types/lyrics";
import { detectBackgroundLine, splitTrailingBackground } from "./bg";

const LINE_HEADER_RE = /^\[(\d+),(\d+)\]/;

const TIMING_RE = /\((\d+),(\d+)\)/;

const parseQRCWords = (rest: string): LyricWord[] => {
  const words: LyricWord[] = [];
  let pos = 0;

  while (pos < rest.length) {
    let timingIdx = rest.indexOf("(", pos);
    while (timingIdx !== -1 && timingIdx + 1 < rest.length && !/\d/.test(rest[timingIdx + 1])) {
      timingIdx = rest.indexOf("(", timingIdx + 1);
    }
    if (timingIdx === -1 || timingIdx + 1 >= rest.length) break;

    const timingSub = rest.slice(timingIdx);
    const timingMatch = TIMING_RE.exec(timingSub);
    if (!timingMatch) break;

    const start = parseInt(timingMatch[1], 10);
    const dur = parseInt(timingMatch[2], 10);

    for (let i = pos; i < timingIdx; i++) {
      if (rest[i] === "(") {
        words.push({ word: "(", startTime: start, endTime: start + dur });
      }
    }

    const wordText = rest.slice(pos, timingIdx).replace(/\(/g, "");
    if (wordText) {
      words.push({ word: wordText, startTime: start, endTime: start + dur });
    }

    pos = timingIdx + timingMatch[0].length;

    if (pos < rest.length && rest[pos] === ")") {
      words.push({ word: ")", startTime: start, endTime: start + dur });
      pos++;
    }
  }

  return words;
};

const extractFromXml = (text: string): string => {
  if (!text.trimStart().startsWith("<")) return text;
  const greedyMatch = text.match(/LyricContent="([\s\S]*)"\s*\/?>/);
  if (greedyMatch) return greedyMatch[1];
  const cdataMatch = text.match(/<!\[CDATA\[([\s\S]*?)\]\]>/);
  if (cdataMatch) return cdataMatch[1];
  const attrMatch = text.match(/LyricContent="([^"]*)"/);
  if (attrMatch) return attrMatch[1];
  return text;
};

const YRC_WORD_RE = /\((\d+),(\d+),\d+\)([^(]*)/g;

const parseYRCWords = (rest: string): LyricWord[] => {
  YRC_WORD_RE.lastIndex = 0;
  const words: LyricWord[] = [];
  let match: RegExpExecArray | null;
  while ((match = YRC_WORD_RE.exec(rest)) !== null) {
    const start = parseInt(match[1], 10);
    const dur = parseInt(match[2], 10);
    words.push({ word: match[3], startTime: start, endTime: start + dur });
  }
  return words;
};

const parseTimedLines = (
  text: string,
  parseWords: (rest: string) => LyricWord[],
  detectBackground: boolean,
): LyricLine[] => {
  const lines: LyricLine[] = [];

  for (const raw of text.split("\n")) {
    const trimmed = raw.trim();
    const header = LINE_HEADER_RE.exec(trimmed);
    if (!header) continue;

    const lineStart = parseInt(header[1], 10);
    const lineDur = parseInt(header[2], 10);
    const words = parseWords(trimmed.slice(header[0].length));
    if (words.length === 0) continue;

    const line: LyricLine = {
      words,
      translatedLyric: "",
      romanLyric: "",
      startTime: lineStart,
      endTime: lineStart + lineDur,
      isBG: detectBackgroundLine(words, detectBackground),
      isDuet: false,
    };
    lines.push(line);
    if (!line.isBG) {
      const bg = splitTrailingBackground(line, detectBackground);
      if (bg) lines.push(bg);
    }
  }

  return lines;
};

export const parseQRC = (text: string, detectBackground = true): LyricLine[] =>
  parseTimedLines(extractFromXml(text), parseQRCWords, detectBackground);

export const parseYRC = (text: string, detectBackground = true): LyricLine[] =>
  parseTimedLines(text, parseYRCWords, detectBackground);
