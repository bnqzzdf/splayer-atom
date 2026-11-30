
import { callKugou } from "@main/apis/kugou";
import type { KGSong } from "@main/apis/kugou/core/types";
import { getCachedLyric, setCachedLyric } from "@main/database/lyricCache";
import { buildFingerprint, getMatchedId, setMatchedId } from "@main/database/lyricMatchCache";
import { coreLog } from "@main/utils/logger";
import type { LyricMatchResult } from "@shared/types/lyrics";
import type { Track } from "@shared/types/player";
import { buildLyricSearchKeyword, pickBestCandidate, type LyricCandidate } from "./utils";

interface LyricResponse {
  code: number;
  lrc?: string;
  krc?: string;
  trans?: string;
  roma?: string;
  message?: string;
}

interface SearchResponse {
  code: number;
  total: number;
  songs?: KGSong[];
}

const pickFormatted = (
  krc?: string,
  lrc?: string,
): { content: string; format: "krc" | "lrc" } | undefined => {
  const krcContent = krc?.trim();
  if (krcContent) return { content: krcContent, format: "krc" };
  const lrcContent = lrc?.trim();
  if (lrcContent) return { content: lrcContent, format: "lrc" };
  return undefined;
};

const fetchLyric = async (args: {
  hash: string;
  name?: string;
  durationMs?: number;
}): Promise<LyricMatchResult | null> => {
  const cached = getCachedLyric("kugou", args.hash);
  if (cached) return cached;
  try {
    const body = await callKugou<LyricResponse>("lyric", {
      hash: args.hash,
      name: args.name ?? "",
      duration: args.durationMs ? Math.round(args.durationMs / 1000) : 0,
    });
    if (body.code !== 200) {
      coreLog.warn(
        `[lyric:kugou] fetchLyric(${args.hash}) code=${body.code}: ${body.message ?? "no message"}`,
      );
      return null;
    }

    const main = pickFormatted(body.krc, body.lrc);
    if (!main) return null;

    const trans = body.trans?.trim();
    const roma = body.roma?.trim();

    const result: LyricMatchResult = {
      platform: "kugou",
      format: main.format,
      content: main.content,
      translation: trans || undefined,
      translationFormat: trans ? "lrc" : undefined,
      romaji: roma || undefined,
      romajiFormat: roma ? "lrc" : undefined,
    };
    setCachedLyric("kugou", args.hash, result);
    return result;
  } catch (err) {
    coreLog.warn(`[lyric:kugou] fetchLyric(${args.hash}) failed:`, err);
    return null;
  }
};

export const getByPlatformId = (hash: string): Promise<LyricMatchResult | null> =>
  fetchLyric({ hash });

export const getByQuery = async (track: Track): Promise<LyricMatchResult | null> => {
  const fingerprint = buildFingerprint(track);
  const cached = getMatchedId(fingerprint, "kugou");
  if (cached) {
    return fetchLyric({
      hash: cached.platformId,
      name: track.title,
      durationMs: track.duration,
    });
  }

  const keyword = buildLyricSearchKeyword(track);
  if (!keyword) return null;

  const candidates: LyricCandidate<{ hash: string }>[] = [];
  try {
    const body = await callKugou<SearchResponse>("search", { keywords: keyword, limit: 25 });
    if (body.code !== 200) return null;
    for (const song of body.songs ?? []) {
      candidates.push({
        name: song.name,
        artist: song.artist,
        album: song.album,
        duration: song.duration,
        extra: { hash: song.hash },
      });
    }
  } catch (err) {
    coreLog.warn(`[lyric:kugou] search("${keyword}") failed:`, err);
    return null;
  }

  const best = pickBestCandidate(candidates, track);
  coreLog.info(
    `[lyric:kugou] fuzzy "${keyword}" → ${candidates.length} hits, best=${best?.name ?? "none"}`,
  );
  if (!best) return null;
  setMatchedId(fingerprint, "kugou", best.extra.hash);
  return fetchLyric({
    hash: best.extra.hash,
    name: best.name,
    durationMs: best.duration,
  });
};
