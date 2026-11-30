import type { Album, Artist, Track } from "@shared/types/player";
import { netease as neteaseApi } from "@/apis/netease";
import { ensureOk, songsToTracks, toAlbum, toArtist } from "@/utils/format/netease";

export const fetchArtist = async (
  artistId: string,
): Promise<{ artist: Artist; tracks: Track[]; albums: Album[] } | null> => {
  const [profile, albums] = await Promise.all([
    neteaseApi.artists({ id: artistId }),
    neteaseApi.artist_album({ id: artistId, limit: 200 }),
  ]);
  const rawArtist = profile?.artist;
  if (!rawArtist) return null;
  return {
    artist: toArtist(rawArtist),
    tracks: songsToTracks(profile?.hotSongs),
    albums: (albums?.hotAlbums ?? []).map(toAlbum),
  };
};

export const fetchArtistSongs = async (
  artistId: string,
  offset: number,
  limit = 50,
): Promise<{ tracks: Track[]; more: boolean }> => {
  const body = await neteaseApi.artist_songs({ id: artistId, offset, limit, order: "hot" });
  return {
    tracks: songsToTracks(body?.songs),
    more: !!body?.more,
  };
};

export const subscribeArtist = async (id: string, subscribe: boolean): Promise<void> => {
  ensureOk(await neteaseApi.artist_sub({ id, t: subscribe ? 1 : 2 }));
};
