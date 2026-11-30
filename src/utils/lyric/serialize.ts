
import type { LyricInput, LyricFormat, LyricLine } from "@shared/types/lyrics";
import type { DownloadLyricFormat } from "@shared/types/download";
import { parseLyric } from "./parse";

const pad2 = (value: number): string => String(value).padStart(2, "0");
const pad3 = (value: number): string => String(value).padStart(3, "0");

const formatLrcTime = (ms: number): string => {
  const totalCs = Math.round(Math.max(0, ms) / 10);
  const cs = totalCs % 100;
  const totalSec = (totalCs - cs) / 100;
  const sec = totalSec % 60;
  const min = (totalSec - sec) / 60;
  return `${pad2(min)}:${pad2(sec)}.${pad2(cs)}`;
};

const formatTtmlTime = (ms: number): string => {
  const total = Math.max(0, Math.round(ms));
  const msPart = total % 1000;
  const totalSec = (total - msPart) / 1000;
  const sec = totalSec % 60;
  const min = (totalSec - sec) / 60;
  return `${pad2(min)}:${pad2(sec)}.${pad3(msPart)}`;
};

const lineMainText = (line: LyricLine): string =>
  line.words
    .map((word) => word.word)
    .join("")
    .trim();

const toLrc = (lines: LyricLine[]): string => {
  const out: string[] = [];
  for (const line of lines) {
    const text = lineMainText(line);
    if (!text) continue;
    const ts = `[${formatLrcTime(line.startTime)}]`;
    out.push(`${ts}${text}`);
    if (line.translatedLyric) out.push(`${ts}${line.translatedLyric}`);
  }
  return out.join("\n");
};

const toEnhancedLrc = (lines: LyricLine[]): string => {
  const out: string[] = [];
  for (const line of lines) {
    if (line.words.length === 0) continue;
    const lineTs = `[${formatLrcTime(line.startTime)}]`;
    const body = line.words
      .map((word) => `<${formatLrcTime(word.startTime)}>${word.word}`)
      .join("");
    if (!body.trim()) continue;
    out.push(`${lineTs}${body}`);
    if (line.translatedLyric) out.push(`${lineTs}${line.translatedLyric}`);
  }
  return out.join("\n");
};

const escapeXml = (text: string): string =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const wordSpans = (line: LyricLine): string =>
  line.words
    .map(
      (word) =>
        `<span begin="${formatTtmlTime(word.startTime)}" end="${formatTtmlTime(word.endTime)}">${escapeXml(word.word)}</span>`,
    )
    .join("");

const roleSpan = (role: string, text: string): string =>
  text ? `<span ttm:role="${role}">${escapeXml(text)}</span>` : "";

const bgSpan = (bg: LyricLine): string =>
  `<span ttm:role="x-bg">${wordSpans(bg)}${roleSpan("x-translation", bg.translatedLyric)}${roleSpan("x-roman", bg.romanLyric)}</span>`;

const paragraph = (main: LyricLine, bgs: LyricLine[]): string => {
  const agent = main.isDuet ? ' ttm:agent="v2"' : "";
  const inner =
    wordSpans(main) +
    roleSpan("x-translation", main.translatedLyric) +
    roleSpan("x-roman", main.romanLyric) +
    bgs.map(bgSpan).join("");
  return `<p begin="${formatTtmlTime(main.startTime)}" end="${formatTtmlTime(main.endTime)}"${agent}>${inner}</p>`;
};

const toTtml = (lines: LyricLine[]): string => {
  const groups: { main: LyricLine; bg: LyricLine[] }[] = [];
  for (const line of lines) {
    if (line.isBG && groups.length) groups[groups.length - 1].bg.push(line);
    else groups.push({ main: line, bg: [] });
  }
  const body = groups.map((group) => `      ${paragraph(group.main, group.bg)}`).join("\n");
  return [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<tt xmlns="http://www.w3.org/ns/ttml" xmlns:ttm="http://www.w3.org/ns/ttml#metadata" xmlns:amll="http://www.example.com/ns/amll">',
    "  <body>",
    "    <div>",
    body,
    "    </div>",
    "  </body>",
    "</tt>",
  ].join("\n");
};

export const buildDownloadLyric = (
  input: LyricInput,
  mainFormat: LyricFormat,
  target: DownloadLyricFormat | "ttml",
): string | null => {
  const lines = parseLyric(input, mainFormat);
  if (lines.length === 0) return null;
  if (target === "ttml") return toTtml(lines);
  const content = target === "enhanced-lrc" ? toEnhancedLrc(lines) : toLrc(lines);
  return content.trim() ? content : null;
};
