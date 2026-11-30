import type { LyricLine, LyricWord } from "@shared/types/lyrics";

const OPEN_PAREN_RE = /^\s*[（(]/;

const CLOSE_PAREN_RE = /[）)]$/;

const HAN_RE = /\p{Script=Han}/u;

const KANA_ONLY_RE = /^[\p{Script=Hiragana}\p{Script=Katakana}\u30fc\s]+$/u;

const joinedWords = (words: LyricWord[]): string => words.map((word) => word.word).join("");

const stripParens = (text: string): string =>
  text
    .replace(/^[\s（(]+/, "")
    .replace(/[）)\s]+$/, "")
    .trim();

const isJapaneseRubyTail = (words: LyricWord[], openIndex: number): boolean => {
  const before = joinedWords(words.slice(0, openIndex)).trim();
  const prevChar = Array.from(before).at(-1) ?? "";
  if (!HAN_RE.test(prevChar)) return false;
  const rubyText = stripParens(joinedWords(words.slice(openIndex)));
  return !!rubyText && KANA_ONLY_RE.test(rubyText);
};

export const detectBackgroundLine = (words: LyricWord[], enabled = true): boolean => {
  if (!enabled) return false;
  if (words.length === 0) return false;
  const first = words[0];
  const last = words[words.length - 1];
  if (!OPEN_PAREN_RE.test(first.word) || !CLOSE_PAREN_RE.test(last.word)) return false;
  first.word = first.word.replace(OPEN_PAREN_RE, "");
  last.word = last.word.replace(CLOSE_PAREN_RE, "");
  return true;
};

export const splitTrailingBackground = (line: LyricLine, enabled = true): LyricLine | null => {
  if (!enabled) return null;
  const words = line.words;
  if (words.length < 2) return null;
  if (OPEN_PAREN_RE.test(words[0].word)) return null;
  if (!CLOSE_PAREN_RE.test(words[words.length - 1].word)) return null;
  let openIndex = -1;
  for (let index = words.length - 1; index >= 1; index--) {
    if (OPEN_PAREN_RE.test(words[index].word)) {
      openIndex = index;
      break;
    }
  }
  if (openIndex < 1) return null;
  if (isJapaneseRubyTail(words, openIndex)) return null;
  const bgWords: LyricWord[] = words.slice(openIndex).map((word) => ({ ...word }));
  bgWords[0].word = bgWords[0].word.replace(OPEN_PAREN_RE, "");
  bgWords[bgWords.length - 1].word = bgWords[bgWords.length - 1].word.replace(CLOSE_PAREN_RE, "");
  const cleaned = bgWords.filter((word) => word.word !== "");
  if (cleaned.length === 0) return null;
  line.words = words.slice(0, openIndex);
  line.endTime = line.words[line.words.length - 1].endTime;
  return {
    words: cleaned,
    translatedLyric: "",
    romanLyric: "",
    startTime: cleaned[0].startTime,
    endTime: cleaned[cleaned.length - 1].endTime,
    isBG: true,
    isDuet: false,
  };
};
