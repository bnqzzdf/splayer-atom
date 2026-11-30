import type { Track } from "@shared/types/player";
import type { LyricMatchResult } from "@shared/types/lyrics";
import type { Platform } from "@shared/types/platform";
import { lyricsClient } from "@/core/lyricsClient";
import { streamingClient } from "@/core/streamingClient";

export const requestPlatformLyric = async (
  platform: Platform,
  track: Track,
): Promise<LyricMatchResult | null> => {
  const byId = track.source === platform;
  const lookupId = platform === "qqmusic" ? (track.extId ?? track.id) : track.id;
  const resp = byId
    ? await lyricsClient.matchById(platform, lookupId)
    : await lyricsClient.matchByQuery(platform, track);
  return resp.ok && resp.data ? resp.data : null;
};

export const requestStreamingLyric = async (track: Track): Promise<string | null> => {
  if (track.source !== "streaming" || !track.serverId || !track.originalId) return null;
  try {
    return await streamingClient.getLyrics(track.serverId, track.originalId, {
      artist: track.artists[0]?.name,
      title: track.title,
    });
  } catch (err) {
    console.warn("[streaming] getLyrics failed:", err);
    return null;
  }
};

export const requestTTMLOverlay = (track: Track, platform: "netease" | "qqmusic") =>
  lyricsClient.fetchTTMLOverlay(track, platform);
