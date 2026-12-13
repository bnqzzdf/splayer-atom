import type { NowPlayingSnapshot, NowPlayingWorkContext } from "@shared/types/nowPlaying";
import type { LyricData } from "@shared/types/lyrics";
import type { Track } from "@shared/types/player";
import { mapTrack } from "./controlAssets";
import { request } from "./controlClient";

export const nowPlayingClient = {
  getLyricOffset: async (trackId: string, source: LyricData): Promise<number> =>
    (
      await request<{ offsetMs: number }>("/now-playing/lyric-offset/query", {
        method: "POST",
        body: JSON.stringify({ trackId, source }),
      })
    ).offsetMs,
  getCurrentPlayback: async (): Promise<NowPlayingSnapshot> => {
    const snapshot = await request<NowPlayingSnapshot>("/now-playing");
    return {
      ...snapshot,
      track: snapshot.track ? mapTrack(snapshot.track) : null,
    };
  },
  getCurrentTrack: async (): Promise<Track | null> =>
    (await nowPlayingClient.getCurrentPlayback()).track,
  getWorkContext: async (): Promise<NowPlayingWorkContext | null> => {
    const response = await request<
      NowPlayingWorkContext | { data?: NowPlayingWorkContext | null } | null
    >("/now-playing/work-context");
    if (!response) return null;
    if (typeof response === "object" && "data" in response && !("movements" in response)) {
      return response.data ?? null;
    }
    return response as NowPlayingWorkContext;
  },
  setLyricOffset: (trackId: string, source: LyricData, offsetMs: number): void => {
    void request("/now-playing/lyric-offset", {
      method: "POST",
      body: JSON.stringify({ trackId, source, offsetMs }),
    }).catch(() => {});
  },
};
