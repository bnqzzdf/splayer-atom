import type { LyricLine } from "@shared/types/lyrics";

const KANA_RE = /[\p{Script=Hiragana}\p{Script=Katakana}\u30FC\uFF66-\uFF9F]/u;

const HANGUL_RE = /[\p{Script=Hangul}\u3130-\u318F]/u;

const HAN_RE = /\p{Script=Han}/u;

const LATIN_RE = /\p{Script=Latin}/u;

const hasTranslation = (line: LyricLine): boolean => line.translatedLyric.trim().length > 0;

export const applyLyricLanguages = (lines: LyricLine[]): void => {
  const lineContents = lines.map((line) => line.words.map((word) => word.word).join(""));

  let hasKana = false;
  let hasHangul = false;
  let kanaUntranslatedCount = 0;
  let hangulUntranslatedCount = 0;

  for (let i = 0; i < lines.length; i++) {
    const content = lineContents[i];
    const isTranslated = hasTranslation(lines[i]);

    if (KANA_RE.test(content)) {
      hasKana = true;
      if (!isTranslated) kanaUntranslatedCount++;
    }
    if (HANGUL_RE.test(content)) {
      hasHangul = true;
      if (!isTranslated) hangulUntranslatedCount++;
    }
  }

  const allKanaTranslated = hasKana && kanaUntranslatedCount === 0;
  const allHangulTranslated = hasHangul && hangulUntranslatedCount === 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const content = lineContents[i];
    const isTranslated = hasTranslation(line);

    if (KANA_RE.test(content)) {
      line.language = "ja";
    } else if (HANGUL_RE.test(content)) {
      line.language = "ko";
    } else if (HAN_RE.test(content)) {
      if (hasKana) {
        line.language = allKanaTranslated && !isTranslated ? "zh-CN" : "ja";
      } else if (hasHangul) {
        line.language = allHangulTranslated && !isTranslated ? "zh-CN" : "ko";
      } else {
        line.language = "zh-CN";
      }
    } else if (LATIN_RE.test(content)) {
      line.language = "und-Latn";
    } else {
      delete line.language;
    }
  }
};
