import type { LyricLine, LyricWord } from "@shared/types/lyrics";
import { BRACKET_TIME_RE, ANGLE_TIME_RE, parseTime, MAX_TIME } from "./timestamp";
import { detectBackgroundLine, splitTrailingBackground } from "./bg";

const META_TAG_RE = /^\[([a-zA-Z]+):(.*?)]$/;

const HAS_ANGLE_TAGS = /<\d+:\d+/;

const extractHeaderTimes = (line: string): { times: number[]; textStart: number } => {
  BRACKET_TIME_RE.lastIndex = 0;
  const times: number[] = [];
  let textStart = 0;
  let match: RegExpExecArray | null;
  while ((match = BRACKET_TIME_RE.exec(line)) !== null) {
    if (match.index !== textStart) break;
    times.push(parseTime(match[1], match[2], match[3]));
    textStart = BRACKET_TIME_RE.lastIndex;
  }
  return { times, textStart };
};

const parseEslrcWords = (content: string): LyricWord[] | null => {
  if (!HAS_ANGLE_TAGS.test(content)) return null;
  ANGLE_TIME_RE.lastIndex = 0;
  const words: LyricWord[] = [];
  let match: RegExpExecArray | null;
  while ((match = ANGLE_TIME_RE.exec(content)) !== null) {
    const startTime = parseTime(match[1], match[2], match[3] ?? "0");
    const wordText = match[4];
    if (!wordText) {
      const lastWord = words[words.length - 1];
      if (lastWord && startTime >= lastWord.startTime) lastWord.endTime = startTime;
      continue;
    }
    words.push({
      startTime,
      endTime: 0,
      word: wordText,
    });
  }
  if (words.length === 0) return null;
  for (let i = 0; i < words.length - 1; i++) {
    if (words[i].endTime <= words[i].startTime) {
      words[i].endTime = words[i + 1].startTime;
    }
  }
  return words;
};

const parseLrcWords = (line: string): LyricWord[] | null => {
  BRACKET_TIME_RE.lastIndex = 0;
  const words: LyricWord[] = [];
  let prevTime = -1;
  let prevTextStart = -1;
  let tagCount = 0;
  let match: RegExpExecArray | null;
  while ((match = BRACKET_TIME_RE.exec(line)) !== null) {
    const time = parseTime(match[1], match[2], match[3]);
    tagCount++;
    if (prevTime >= 0 && prevTextStart >= 0) {
      const word = line.slice(prevTextStart, match.index);
      if (word) {
        words.push({ startTime: prevTime, endTime: time, word });
      }
    }
    prevTime = time;
    prevTextStart = BRACKET_TIME_RE.lastIndex;
  }
  if (tagCount < 2 || words.length === 0) return null;
  if (prevTextStart < line.length) {
    const word = line.slice(prevTextStart);
    if (word) {
      words.push({ startTime: prevTime, endTime: 0, word });
    }
  }
  return words;
};

const parseLrcPayload = (line: string, detectBackground: boolean = true): LyricLine[] => {
  const { times, textStart } = extractHeaderTimes(line);
  if (times.length === 0) return [];
  const content = line.slice(textStart);
  if (!content.trim()) {
    const lines: LyricLine[] = [];
    for (const t of times) {
      lines.push({
        words: [],
        translatedLyric: "",
        romanLyric: "",
        startTime: t,
        endTime: 0,
        isBG: false,
        isDuet: false,
      });
    }
    return lines;
  }
  const eslrcWords = parseEslrcWords(content);
  if (eslrcWords) {
    const lines: LyricLine[] = [];
    for (const _ of times) {
      const words = times.length > 1 ? eslrcWords.map((w) => ({ ...w })) : eslrcWords;
      lines.push({
        words,
        translatedLyric: "",
        romanLyric: "",
        startTime: words[0].startTime,
        endTime: words[words.length - 1].endTime,
        isBG: detectBackgroundLine(words, detectBackground),
        isDuet: false,
      });
    }
    return lines;
  }
  const lrcWords = parseLrcWords(line);
  if (lrcWords) {
    const lines: LyricLine[] = [];
    lines.push({
      words: lrcWords,
      translatedLyric: "",
      romanLyric: "",
      startTime: lrcWords[0].startTime,
      endTime: lrcWords[lrcWords.length - 1].endTime,
      isBG: detectBackgroundLine(lrcWords, detectBackground),
      isDuet: false,
    });
    return lines;
  }
  const lineWords = [{ startTime: 0, endTime: 0, word: content.trim() }];
  const isBG = detectBackgroundLine(lineWords, detectBackground);
  const lines: LyricLine[] = [];
  for (const t of times) {
    lines.push({
      words: [{ startTime: t, endTime: 0, word: lineWords[0].word }],
      translatedLyric: "",
      romanLyric: "",
      startTime: t,
      endTime: 0,
      isBG,
      isDuet: false,
    });
  }
  return lines;
};

const parseLrcLine = (line: string, detectBackground: boolean = true): LyricLine[] => {
  const trimmed = line.trim();
  if (!trimmed) return [];

  const match = META_TAG_RE.exec(trimmed);
  if (match) {
    const key = match[1];
    const value = match[2];

    if (key === "bg") {
      const lines = parseLrcPayload(value, detectBackground);
      if (lines.length === 1) {
        lines[0].isBG = true;
        return lines;
      }
    }

    return [];
  }

  if (line.startsWith("{")) return [];

  const lines = parseLrcPayload(trimmed, detectBackground);
  const result: LyricLine[] = [];
  for (const line of lines) {
    result.push(line);
    if (!line.isBG) {
      const bg = splitTrailingBackground(line, detectBackground);
      if (bg) result.push(bg);
    }
  }
  return result;
};

export const parseLRC = (text: string, detectBackground = true): LyricLine[] => {
  const lines: LyricLine[] = [];
  for (const rawLine of text.split("\n")) {
    lines.push(...parseLrcLine(rawLine, detectBackground));
  }
  lines.sort((a, b) => a.startTime - b.startTime);
  const merged: LyricLine[] = [];
  for (const line of lines) {
    const prev = merged[merged.length - 1];
    if (prev && prev.startTime === line.startTime) {
      const text = line.words
        .map((w) => w.word)
        .join("")
        .trim();
      if (!text) continue;
      if (!prev.translatedLyric) prev.translatedLyric = text;
      else if (!prev.romanLyric) prev.romanLyric = text;
      continue;
    }
    merged.push(line);
  }

  let lastStartTime = MAX_TIME;
  for (let i = merged.length - 1; i >= 0; i--) {
    const line = merged[i];
    if (line.endTime <= line.startTime) {
      line.endTime = lastStartTime;
    }
    const lastWord = line.words[line.words.length - 1];
    if (lastWord && lastWord.endTime <= lastWord.startTime) {
      lastWord.endTime = line.endTime;
    }
    if (line.words.length === 1 && line.words[0].endTime <= line.words[0].startTime) {
      line.words[0].endTime = line.endTime;
    }
    lastStartTime = line.startTime;
  }
  return merged.filter(
    (line) =>
      line.words
        .map((w) => w.word)
        .join("")
        .trim() !== "",
  );
};
