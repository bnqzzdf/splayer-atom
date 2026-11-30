import type { Album, Track } from "@shared/types/player";
import { netease as neteaseApi } from "@/apis/netease";
import { ensureOk, songsToTracks, toAlbum } from "@/utils/format/netease";

export const fetchAlbum = async (
  albumId: string,
): Promise<{ album: Album; tracks: Track[]; description?: string } | null> => {
  const body = await neteaseApi.album({ id: albumId });
  const raw = body?.album;
  if (!raw) return null;
  const album = toAlbum(raw);
  return {
    album,
    tracks: songsToTracks(body?.songs).map((track) => ({
      ...track,
      album: track.album ? { ...track.album, artist: track.album.artist ?? album.artist } : album,
    })),
    description: typeof raw.description === "string" ? raw.description : undefined,
  };
};

export const subscribeAlbum = async (id: string, subscribe: boolean): Promise<void> => {
  ensureOk(await neteaseApi.album_sub({ id, t: subscribe ? 1 : 2 }));
};
