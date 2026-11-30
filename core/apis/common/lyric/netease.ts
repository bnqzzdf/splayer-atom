
import { callNetease } from "@main/apis/netease";
import { getCachedLyric, setCachedLyric } from "@main/database/lyricCache";
import { buildFingerprint, getMatchedId, setMatchedId } from "@main/database/lyricMatchCache";
import { coreLog } from "@main/utils/logger";
import type { LyricMatchResult } from "@shared/types/lyrics";
import type { Track } from "@shared/types/player";
import { prefetchTTML } from "./ttml";
import { buildLyricSearchKeyword, pickBestCandidate, type LyricCandidate } from "./utils";

const pickMain = (
  yrc?: string,
  lrc?: string,
): { content: string; format: "yrc" | "lrc" } | undefined => {
  const yrcContent = yrc?.trim();
  if (yrcContent) return { content: yrcContent, format: "yrc" };
  const lrcContent = lrc?.trim();
  if (lrcContent) return { content: lrcContent, format: "lrc" };
  return undefined;
};

const pickSub = (
  yPaired?: string,
  plain?: string,
): { content: string; format: "lrc" } | undefined => {
  const preferred = yPaired?.trim();
  if (preferred) return { content: preferred, format: "lrc" };
  const fallback = plain?.trim();
  if (fallback) return { content: fallback, format: "lrc" };
  return undefined;
};

export const getByPlatformId = async (id: string): Promise<LyricMatchResult | null> => {
  prefetchTTML("netease", [id]);
  const cached = getCachedLyric("netease", id);
  if (cached) {
    if (cached.translationFormat === "yrc") cached.translationFormat = "lrc";
    if (cached.romajiFormat === "yrc") cached.romajiFormat = "lrc";
    return cached;
  }
  try {
    const { status, body } = await callNetease("lyric_new", { id });
    if (status !== 200 || body.code !== 200) return null;
    const main = pickMain(body.yrc?.lyric, body.lrc?.lyric);
    if (!main) return null;
    const trans = pickSub(body.ytlrc?.lyric, body.tlyric?.lyric);
    const roma = pickSub(body.yromalrc?.lyric, body.romalrc?.lyric);
    const result: LyricMatchResult = {
      platform: "netease",
      format: main.format,
      content: main.content,
      translation: trans?.content,
      translationFormat: trans?.format,
      romaji: roma?.content,
      romajiFormat: roma?.format,
    };
    setCachedLyric("netease", id, result);
    return result;
  } catch (err) {
    coreLog.warn(`[lyric:netease] getByPlatformId(${id}) failed:`, err);
    return null;
  }
};

export const getByQuery = async (track: Track): Promise<LyricMatchResult | null> => {
  const fingerprint = buildFingerprint(track);
  const cached = getMatchedId(fingerprint, "netease");
  if (cached) return getByPlatformId(cached.platformId);

  const keyword = buildLyricSearchKeyword(track);
  if (!keyword) return null;
  const candidates: LyricCandidate<{ id: string }>[] = [];
  try {
    const { status, body } = await callNetease("search", {
      keywords: keyword,
      type: 1,
      limit: 20,
    });
    if (status !== 200) return null;
    const songs = body.result?.songs ?? [];
    for (const song of songs) {
      candidates.push({
        name: song.name,
        artist: (song.artists ?? []).map((artist: { name: string }) => artist.name).join(" / "),
        album: song.album?.name,
        duration: song.duration,
        extra: { id: String(song.id) },
      });
    }
  } catch (err) {
    coreLog.warn(`[lyric:netease] search("${keyword}") failed:`, err);
    return null;
  }
  const best = pickBestCandidate(candidates, track);
  coreLog.info(
    `[lyric:netease] fuzzy "${keyword}" → ${candidates.length} hits, best=${best?.name ?? "none"}`,
  );
  if (!best) return null;
  setMatchedId(fingerprint, "netease", best.extra.id);
  return getByPlatformId(best.extra.id);
};
