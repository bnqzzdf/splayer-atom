
import { normalize, normalizeTrackArtists } from "@main/apis/common/lyric/utils";
import type { LyricMatchExtra } from "@shared/types/lyrics";
import type { Track } from "@shared/types/player";
import type { Platform } from "@shared/types/platform";
import { getDb } from "./index";

const TTL_MS = 30 * 24 * 60 * 60 * 1000;

const DURATION_BUCKET_MS = 5000;
const FINGERPRINT_VERSION = "v2";

export interface MatchedRecord {
  platformId: string;
  extra?: LyricMatchExtra;
}

export const buildFingerprint = (track: Track): string => {
  const title = normalize(track.title);
  const artist = normalizeTrackArtists(track).join("");
  const bucket = track.duration ? Math.round(track.duration / DURATION_BUCKET_MS) : 0;
  return `${FINGERPRINT_VERSION}|${title}|${artist}|${bucket}`;
};

const parseExtra = (raw: string | null): LyricMatchExtra | undefined => {
  if (!raw) return undefined;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? (parsed as LyricMatchExtra) : undefined;
  } catch {
    return undefined;
  }
};

export const getMatchedId = (fingerprint: string, platform: Platform): MatchedRecord | null => {
  const row = getDb()
    .prepare(
      "SELECT platform_id, extra, matched_at FROM lyric_match_cache WHERE fingerprint = ? AND platform = ?",
    )
    .get(fingerprint, platform) as
    { platform_id: string; extra: string | null; matched_at: number } | undefined;
  if (!row) return null;
  if (Date.now() - row.matched_at > TTL_MS) return null;
  return {
    platformId: row.platform_id,
    extra: parseExtra(row.extra),
  };
};

export const setMatchedId = (
  fingerprint: string,
  platform: Platform,
  platformId: string,
  extra?: LyricMatchExtra,
): void => {
  const extraJson = extra ? JSON.stringify(extra) : null;
  getDb()
    .prepare(
      `INSERT INTO lyric_match_cache (fingerprint, platform, platform_id, extra, matched_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(fingerprint, platform) DO UPDATE SET
         platform_id = excluded.platform_id,
         extra = excluded.extra,
         matched_at = excluded.matched_at`,
    )
    .run(fingerprint, platform, platformId, extraJson, Date.now());
};

export const clearLyricMatchCache = (): void => {
  getDb().prepare("DELETE FROM lyric_match_cache").run();
};
