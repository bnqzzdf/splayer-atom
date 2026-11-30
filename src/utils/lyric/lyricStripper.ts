
import type { LyricLine } from "@shared/types/lyrics";
import type { Track } from "@shared/types/player";
import { useSettingsStore } from "@/stores/settings";
import {
  keywords as defaultExcludeKeywords,
  regexes as defaultExcludeRegexes,
} from "./excludeRules";

const STRICT_MATCH_SEPARATORS = new Set([
  ":",
  "：",
  ",",
  "，",
  ".",
  "。",
  "!",
  "！",
  "-",
  "_",
  "(",
  "（",
  "[",
  "【",
  "{",
  "『",
  "「",
]);

interface ScanLimitConfig {
  ratio: number;
  minLines: number;
  maxLines: number;
}

export interface StripOptions {
  keywords: string[];
  regexPatterns: string[];
  softMatchRegexes?: string[];
  matchMetadata?: {
    title?: string;
    artists?: string[];
  };
}

const DEFAULT_HEADER_LIMIT: ScanLimitConfig = {
  ratio: 0.2,
  minLines: 20,
  maxLines: 70,
};

const DEFAULT_FOOTER_LIMIT: ScanLimitConfig = {
  ratio: 0.2,
  minLines: 20,
  maxLines: 50,
};

const calculateScanLimit = (config: ScanLimitConfig, totalLines: number): number => {
  const proportional = Math.ceil(totalLines * config.ratio);
  const clamped = Math.max(config.minLines, Math.min(proportional, config.maxLines));
  return Math.min(clamped, totalLines);
};

const getLineText = (line: LyricLine): string => {
  if (!line || !line.words) return "";
  return line.words
    .map((w) => w.word)
    .join("")
    .trim();
};

const cleanTextForCheck = (text: string): string => {
  let processed = text.trim();
  const brackets: ReadonlyArray<readonly [string, string]> = [
    ["(", ")"],
    ["（", "）"],
    ["【", "】"],
    ["[", "]"],
    ["{", "}"],
    ["『", "』"],
    ["「", "」"],
  ];

  let changed = true;
  let loopCount = 0;
  while (changed && loopCount < 5) {
    changed = false;
    loopCount++;
    for (const [open, close] of brackets) {
      if (processed.startsWith(open)) {
        if (processed.endsWith(close)) {
          processed = processed.slice(open.length, processed.length - close.length).trim();
          changed = true;
          break;
        }
        const closeIdx = processed.indexOf(close);
        if (closeIdx > -1) {
          const contentAfter = processed.slice(closeIdx + close.length).trim();
          if (contentAfter.length > 0) {
            processed = contentAfter;
            changed = true;
            break;
          }
        }
      }
    }
  }
  return processed;
};

const normalizeKw = (s: string): string => s.toLowerCase().replace(/\s+/g, "");

const isStrictMatch = (
  text: string,
  normalizedKeywords: readonly string[],
  regexes: readonly RegExp[],
): boolean => {
  const cleaned = cleanTextForCheck(text);
  const normalizedText = normalizeKw(cleaned);

  for (const kw of normalizedKeywords) {
    if (normalizedText.startsWith(kw)) {
      if (normalizedText.length === kw.length) return true;
      if (STRICT_MATCH_SEPARATORS.has(normalizedText.charAt(kw.length))) return true;
    }
  }
  for (const reg of regexes) {
    if (reg.test(text)) return true;
  }
  return false;
};

const looksLikeMetadata = (text: string, softRegexes: readonly RegExp[]): boolean => {
  const cleaned = cleanTextForCheck(text);
  if (cleaned.includes(":") || cleaned.includes("：") || cleaned.includes("-")) return true;
  for (const reg of softRegexes) {
    if (reg.test(text)) return true;
  }
  return false;
};

const findHeaderCutoff = (
  lines: readonly LyricLine[],
  startIndex: number,
  normalizedKeywords: readonly string[],
  regexes: readonly RegExp[],
  softRegexes: readonly RegExp[],
  limit: number,
): number => {
  let lastValidMetadataIndex = startIndex - 1;
  for (let i = startIndex; i < limit; i++) {
    if (i >= lines.length) break;
    const text = getLineText(lines[i]);
    if (!text) continue;
    const strict = isStrictMatch(text, normalizedKeywords, regexes);
    const weak = looksLikeMetadata(text, softRegexes);
    if (!strict && !weak) break;
    if (strict) lastValidMetadataIndex = i;
  }
  return lastValidMetadataIndex + 1;
};

const findFooterCutoff = (
  lines: readonly LyricLine[],
  startIndex: number,
  normalizedKeywords: readonly string[],
  regexes: readonly RegExp[],
  softRegexes: readonly RegExp[],
  limit: number,
): number => {
  if (startIndex >= lines.length) return startIndex;
  const scanEnd = Math.max(startIndex, lines.length - limit);
  let firstValidFooterIndex = lines.length;
  for (let i = lines.length - 1; i >= scanEnd; i--) {
    const text = getLineText(lines[i]);
    if (!text) continue;
    const strict = isStrictMatch(text, normalizedKeywords, regexes);
    const weak = looksLikeMetadata(text, softRegexes);
    if (!strict && !weak) break;
    if (strict) firstValidFooterIndex = i;
  }
  return firstValidFooterIndex;
};

export const stripLyricMetadata = (
  lines: readonly LyricLine[],
  options: StripOptions,
): LyricLine[] => {
  if (!lines || lines.length === 0) return [];

  let scanStartIndex = 0;
  if (options.matchMetadata) {
    const { title, artists } = options.matchMetadata;
    const firstLineText = getLineText(lines[0]);
    if (title && artists && artists.length > 0 && firstLineText) {
      const lowerText = firstLineText.toLowerCase();
      const lowerTitle = title.toLowerCase();
      if (lowerText.includes(lowerTitle)) {
        const hasAnyArtist = artists.some((artist) => lowerText.includes(artist.toLowerCase()));
        if (hasAnyArtist) scanStartIndex = 1;
      }
    }
  }

  if (
    scanStartIndex === 0 &&
    (!options.keywords || options.keywords.length === 0) &&
    (!options.regexPatterns || options.regexPatterns.length === 0) &&
    (!options.softMatchRegexes || options.softMatchRegexes.length === 0)
  ) {
    return lines as LyricLine[];
  }

  const regexes: RegExp[] = [];
  options.regexPatterns?.forEach((p) => {
    try {
      if (p.trim()) regexes.push(new RegExp(p, "i"));
    } catch (e) {
      console.warn(`[lyricStripper] 无效的正则表达式: ${p}`, e);
    }
  });

  const softRegexes: RegExp[] = [];
  options.softMatchRegexes?.forEach((p) => {
    try {
      if (p.trim()) softRegexes.push(new RegExp(p, "i"));
    } catch (e) {
      console.warn(`[lyricStripper] 无效的弱匹配正则: ${p}`, e);
    }
  });

  const normalizedKeywords = (options.keywords ?? []).map(normalizeKw);
  const totalLines = lines.length;

  const headerLimit = calculateScanLimit(DEFAULT_HEADER_LIMIT, totalLines);
  const startIdx = findHeaderCutoff(
    lines,
    scanStartIndex,
    normalizedKeywords,
    regexes,
    softRegexes,
    headerLimit,
  );

  const footerLimit = calculateScanLimit(DEFAULT_FOOTER_LIMIT, totalLines);
  const endIdx = findFooterCutoff(
    lines,
    startIdx,
    normalizedKeywords,
    regexes,
    softRegexes,
    footerLimit,
  );

  if (startIdx === 0 && endIdx === lines.length) return lines as LyricLine[];

  return lines.slice(startIdx, endIdx);
};

export const applyLyricExclude = (lines: LyricLine[], track: Track | null): LyricLine[] => {
  if (lines.length === 0) return lines;

  const settings = useSettingsStore().lyric;
  if (!settings.enableExcludeLyrics) return lines;

  const mergedKeywords = [
    ...new Set([...defaultExcludeKeywords, ...settings.excludeLyricsUserKeywords]),
  ];
  const mergedRegexes = [
    ...new Set([...defaultExcludeRegexes, ...settings.excludeLyricsUserRegexes]),
  ];

  const artistNames = track?.artists?.map((a) => a.name).filter(Boolean) ?? [];

  return stripLyricMetadata(lines, {
    keywords: mergedKeywords,
    regexPatterns: mergedRegexes,
    matchMetadata: {
      title: track?.title || undefined,
      artists: artistNames,
    },
  });
};
