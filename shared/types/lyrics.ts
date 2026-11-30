import type { Platform } from "./platform";
import type { Track } from "./player";

export type LyricFormat = "ttml" | "lys" | "yrc" | "qrc" | "krc" | "lrc" | "srt" | "ass";

export const DEFAULT_LYRIC_FORMAT_ORDER: readonly LyricFormat[] = [
  "ttml",
  "lys",
  "qrc",
  "krc",
  "yrc",
  "lrc",
  "ass",
  "srt",
];

export type LyricSource = "external" | "embedded" | "online";

export type LyricLanguage = "ja" | "ko" | "zh-CN" | "und-Latn";

export type LyricData = {
  source: LyricSource;
  format: LyricFormat;
  platform?: Platform;
} | null;

export const lyricOffsetSourceKey = (source: LyricData): string => {
  if (!source) return "";
  return source.source === "online" && source.platform
    ? `online:${source.platform}`
    : source.source;
};

export const isSameLyricOffsetSource = (left: LyricData, right: LyricData): boolean =>
  lyricOffsetSourceKey(left) === lyricOffsetSourceKey(right);

export interface LyricSpan {
  startTime: number;
  endTime: number;
  word: string;
}

export interface LyricWord extends LyricSpan {
  romanWord?: string;
  obscene?: boolean;
  ruby?: LyricSpan[];
}

export interface LyricLine {
  language?: LyricLanguage;
  words: LyricWord[];
  translatedLyric: string;
  romanLyric: string;
  startTime: number;
  endTime: number;
  isBG: boolean;
  isDuet: boolean;
}

export interface LyricInput {
  content: string;
  translation?: string;
  translationFormat?: LyricFormat;
  romaji?: string;
  romajiFormat?: LyricFormat;
}

export interface LyricMatchExtra {
  mid?: string;
}

export interface LyricMatchResult extends LyricInput {
  platform: Platform;
  format: LyricFormat;
  extra?: LyricMatchExtra;
}

export type LyricMatchResponse =
  { ok: true; data: LyricMatchResult | null } | { ok: false; error: string };

export type LyricTTMLResponse = { ok: true; data: string | null } | { ok: false; error: string };

export interface LyricsApi {
  matchById: (platform: Platform, id: string) => Promise<LyricMatchResponse>;
  matchByQuery: (platform: Platform, track: Track) => Promise<LyricMatchResponse>;
  fetchTTMLOverlay: (track: Track, platform: "netease" | "qqmusic") => Promise<LyricTTMLResponse>;
  matchLocalTTML: (track: Track) => Promise<LyricTTMLResponse>;
}
