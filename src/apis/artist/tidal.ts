
import type { Album, Artist, Track } from "@shared/types/player";
import { tidalCall } from "@/apis/tidal";
import {
  songsToTracks,
  toAlbum,
  toArtist,
  type TidalAlbum,
  type TidalArtist,
  type TidalTrack,
} from "@/utils/format/tidal";

interface TidalArtistResponse extends TidalArtist {
  bio?: string;
}

interface TidalArtistAlbumsResponse {
  items?: TidalAlbum[];
  totalNumberOfItems?: number;
}

interface TidalArtistTopTracksResponse {
  items?: TidalTrack[];
  totalNumberOfItems?: number;
}

export const fetchArtist = async (
  artistId: string,
): Promise<{ artist: Artist; tracks: Track[]; albums: Album[] } | null> => {
  const [artistResp, topTracksResp, albumsResp] = await Promise.all([
    tidalCall<TidalArtistResponse>("artist_get", { artist_id: artistId }),
    tidalCall<TidalArtistTopTracksResponse>("artist_getTopTracks", {
      artist_id: artistId,
      limit: 50,
    }),
    tidalCall<TidalArtistAlbumsResponse>("artist_getAlbums", {
      artist_id: artistId,
      limit: 50,
    }),
  ]);
  if (!artistResp?.id) return null;
  return {
    artist: toArtist(artistResp),
    tracks: songsToTracks(topTracksResp?.items),
    albums: (albumsResp?.items ?? []).map(toAlbum),
  };
};
