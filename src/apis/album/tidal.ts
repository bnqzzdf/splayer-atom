
import type { Album, Track } from "@shared/types/player";
import { tidalCall } from "@/apis/tidal";
import { songsToTracks, toAlbum, type TidalAlbum, type TidalTrack } from "@/utils/format/tidal";

interface TidalAlbumTracksResponse {
  items?: TidalTrack[];
  totalNumberOfItems?: number;
}

const fetchAlbumTracks = async (
  albumId: string,
  firstPage: TidalAlbumTracksResponse,
): Promise<TidalTrack[]> => {
  const limit = 50;
  const tracks = [...(firstPage.items ?? [])];
  const total = firstPage.totalNumberOfItems;
  while (tracks.length >= limit && (total == null || tracks.length < total)) {
    const page = await tidalCall<TidalAlbumTracksResponse>("album_getTracks", {
      album_id: albumId,
      limit,
      offset: tracks.length,
    });
    const items = page?.items ?? [];
    if (items.length === 0) break;
    tracks.push(...items);
    if (items.length < limit) break;
  }
  return tracks;
};

export const fetchAlbum = async (
  albumId: string,
): Promise<{ album: Album; tracks: Track[]; description?: string } | null> => {
  const [data, firstPage] = await Promise.all([
    tidalCall<TidalAlbum>("album_get", { album_id: albumId }),
    tidalCall<TidalAlbumTracksResponse>("album_getTracks", { album_id: albumId, limit: 50 }),
  ]);
  if (!data?.id) return null;
  const tracks = await fetchAlbumTracks(albumId, firstPage ?? {});
  const album = toAlbum(data);
  return {
    album,
    tracks: songsToTracks(tracks).map((track) => ({
      ...track,
      album: track.album ? { ...track.album, artist: track.album.artist ?? album.artist } : album,
    })),
    description: data.description,
  };
};
