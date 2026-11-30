import type { LyricFormat, LyricInput, LyricLine } from "@shared/types/lyrics";
import { DEFAULT_LYRIC_FORMAT_ORDER } from "@shared/types/lyrics";
import { parseLRC } from "./parseLRC";
import { parseQRC, parseYRC } from "./parseTimedLyric";
import { parseKRC } from "./parseKRC";
import { parseTTML } from "./parseTTML";
import { parseLyS } from "./parseLyS";
import { parseSRT } from "./parseSRT";
import { parseASS } from "./parseASS";
import { normalizeKangxi } from "./kangxi";

export interface ParseLyricOptions {
  detectBackground?: boolean;
}

export const bestExternalIndex = (
  lyrics: { format: LyricFormat }[],
  priority?: readonly LyricFormat[],
): number => {
  if (lyrics.length === 0) return -1;
  const order = priority && priority.length > 0 ? priority : DEFAULT_LYRIC_FORMAT_ORDER;
  let bestIdx = 0;
  let bestPriority = order.length;
  for (let i = 0; i < lyrics.length; i++) {
    const p = order.indexOf(lyrics[i].format);
    const rank = p === -1 ? order.length : p;
    if (rank < bestPriority) {
      bestPriority = rank;
      bestIdx = i;
    }
  }
  return bestIdx;
};

export const detectFormat = (text: string): LyricFormat => {
  const trimmed = text.trimStart();
  if (trimmed.startsWith("[Script Info]") || /^\[V4\+? Styles\]/m.test(text)) return "ass";
  if (/^\d+\r?\n\d{1,2}:\d{2}:\d{2}[,.]\d{1,3}\s*-->/.test(trimmed)) return "srt";
  if (trimmed.startsWith("<?xml") || trimmed.startsWith("<")) {
    if (/LyricContent="|<QrcInfos|<Lyric_/.test(text)) return "qrc";
    if (trimmed.startsWith("<tt") || /<tt\s/i.test(text)) return "ttml";
  }
  if (/\[\d+,\d+\]\(\d+,\d+,\d+\)/.test(text)) return "yrc";
  if (/\[\d+,\d+\][^[\n]+\(\d+,\d+\)/.test(text)) return "qrc";
  if (/^\[\d\][^[\]]+\(\d+,\d+\)/m.test(text)) return "lys";
  return "lrc";
};

const parseContent = (
  text: string,
  format: LyricFormat,
  preferredLang = "",
  options: ParseLyricOptions = {},
): LyricLine[] => {
  const detectBackground = options.detectBackground !== false;
  switch (format) {
    case "ttml":
      return parseTTML(text, preferredLang);
    case "qrc":
      return parseQRC(text, detectBackground);
    case "krc":
      return parseKRC(text, detectBackground);
    case "yrc":
      return parseYRC(text, detectBackground);
    case "lrc":
      return parseLRC(text, detectBackground);
    case "lys":
      return parseLyS(text);
    case "srt":
      return parseSRT(text);
    case "ass":
      return parseASS(text);
  }
};

export const parseLyric = (
  input: LyricInput,
  format: LyricFormat,
  preferredLang = "",
  options: ParseLyricOptions = {},
): LyricLine[] => {
  const lines = parseContent(normalizeKangxi(input.content), format, preferredLang, options);
  if (input.translation && input.translationFormat) {
    pairTranslation(
      lines,
      parseContent(normalizeKangxi(input.translation), input.translationFormat, "", options),
      "translatedLyric",
    );
  }
  if (input.romaji && input.romajiFormat) {
    pairTranslation(
      lines,
      parseContent(normalizeKangxi(input.romaji), input.romajiFormat, "", options),
      "romanLyric",
    );
  }
  return lines;
};

const ALIGN_TOLERANCE_MS = 300;

const lineText = (line: LyricLine): string =>
  line.words
    .map((w) => w.word)
    .join("")
    .trim();

const isMeaningfulTrans = (text: string): boolean =>
  !!text && text !== "//" && !text.includes("作品的著作权");

export const pairTranslation = (
  lines: LyricLine[],
  transLines: LyricLine[],
  field: "translatedLyric" | "romanLyric",
): void => {
  const trans = [...transLines].sort((a, b) => a.startTime - b.startTime);
  let i = 0;
  let j = 0;
  while (i < lines.length && j < trans.length) {
    const diff = lines[i].startTime - trans[j].startTime;
    if (Math.abs(diff) <= ALIGN_TOLERANCE_MS) {
      const text = lineText(trans[j]);
      if (isMeaningfulTrans(text)) lines[i][field] = text;
      i++;
      j++;
    } else if (diff < 0) {
      i++;
    } else {
      j++;
    }
  }
};
