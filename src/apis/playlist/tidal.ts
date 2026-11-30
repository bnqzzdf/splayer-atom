
import type { Playlist, Track } from "@shared/types/player";
import { tidalCall } from "@/apis/tidal";
import {
  songsToTracks,
  toPlaylist,
  type TidalPlaylist,
  type TidalTrack,
} from "@/utils/format/tidal";

interface TidalPlaylistTracksResponse {
  items?: TidalTrack[];
  totalNumberOfItems?: number;
}

export const fetchPlaylist = async (
  playlistId: string,
): Promise<{ playlist: Playlist; tracks: Track[] } | null> => {
  const [data, tracksData] = await Promise.all([
    tidalCall<TidalPlaylist>("playlist_get", { playlist_id: playlistId }),
    tidalCall<TidalPlaylistTracksResponse>("playlist_getTracks", {
      playlist_id: playlistId,
      limit: 100,
    }),
  ]);
  if (!data?.uuid) return null;
  return {
    playlist: toPlaylist(data),
    tracks: songsToTracks(tracksData?.items),
  };
};
