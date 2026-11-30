import type { LyricWord } from "@shared/types/lyrics";

const CJK_RE = /^[\p{Unified_Ideograph}\u0800-\u9FFC]+$/u;

export const isCJK = (char: string): boolean => CJK_RE.test(char);

const hasSegmenter = typeof Intl !== "undefined" && typeof Intl.Segmenter !== "undefined";

const makeAtom = (
  word: string,
  romanWord: string,
  obscene: boolean,
  startTime: number,
  endTime: number,
): LyricWord => ({ word, romanWord, startTime, endTime, obscene });

export const chunkAndSplitLyricWords = (words: LyricWord[]): (LyricWord | LyricWord[])[] => {
  const atoms: LyricWord[] = [];

  for (const w of words) {
    const content = w.word.trim();
    const romanWord = w.romanWord ?? "";
    const obscene = w.obscene ?? false;

    if (content.length === 0 || (w.ruby?.length ?? 0) > 0) {
      atoms.push({ ...w });
      continue;
    }

    const parts = w.word.split(/(\s+)/).filter((p) => p.length > 0);
    const totalLen = w.word.replace(/\s/g, "").length || 1;
    const duration = w.endTime - w.startTime;
    let offset = 0;

    for (const part of parts) {
      if (!part.trim()) {
        const t = w.startTime + (offset / totalLen) * duration;
        atoms.push(makeAtom(part, "", obscene, t, t));
        continue;
      }

      if (isCJK(part) && part.length > 1 && romanWord.trim().length === 0) {
        const charDur = duration / totalLen;
        for (const char of part) {
          const t = w.startTime + (offset / totalLen) * duration;
          atoms.push(makeAtom(char, "", obscene, t, t + charDur));
          offset++;
        }
      } else {
        const t = w.startTime + (offset / totalLen) * duration;
        const partDur = (part.length / totalLen) * duration;
        atoms.push(makeAtom(part, romanWord, obscene, t, t + partDur));
        offset += part.length;
      }
    }
  }

  if (!hasSegmenter) return atoms;

  const fullText = atoms.map((a) => a.word).join("");
  const segments = new Intl.Segmenter(undefined, { granularity: "word" });
  const result: (LyricWord | LyricWord[])[] = [];
  let atomIdx = 0;
  let actual = 0;
  let expected = 0;
  let group: LyricWord[] = [];

  for (const seg of segments.segment(fullText)) {
    expected += seg.segment.length;

    while (actual < expected && atomIdx < atoms.length) {
      const atom = atoms[atomIdx++];
      group.push(atom);
      actual += atom.word.length;
    }

    if (actual === expected) {
      while (group.length > 1 && !group[0].word.trim()) {
        result.push(group.shift()!);
      }
      result.push(group.length === 1 ? group[0] : group);
      group = [];
    }
  }

  while (atomIdx < atoms.length) {
    result.push(atoms[atomIdx++]);
  }
  if (group.length > 0) {
    result.push(group.length === 1 ? group[0] : group);
  }

  return result;
};

const LETTER_OR_DIGIT_RE = /[\p{L}\p{N}]/u;

export const needsSpaceBetween = (prevText: string, nextText: string): boolean => {
  if (!prevText || !nextText) return false;
  const lastChar = prevText[prevText.length - 1];
  const firstChar = nextText[0];
  if (isCJK(lastChar) || isCJK(firstChar)) return false;
  return LETTER_OR_DIGIT_RE.test(lastChar) && LETTER_OR_DIGIT_RE.test(firstChar);
};
