import type { StreamingLibrarySnapshot, StreamingSearchResult } from "@shared/types/streaming";
import {
  getAlbums,
  getArtists,
  getPlaylists,
  getTracks,
  searchTracks,
} from "@main/database/streaming";

export const getLibrarySnapshot = (serverId: string): StreamingLibrarySnapshot => ({
  songs: getTracks(serverId),
  albums: getAlbums(serverId),
  artists: getArtists(serverId),
  playlists: getPlaylists(serverId),
});

export const searchLibrary = (serverId: string, query: string): StreamingSearchResult => {
  const needle = query.trim().toLocaleLowerCase();
  if (!needle) return { songs: [], albums: [], artists: [], playlists: [] };
  return {
    songs: searchTracks(serverId, query),
    albums: getAlbums(serverId).filter(
      (album) =>
        album.name.toLocaleLowerCase().includes(needle) ||
        album.artist?.toLocaleLowerCase().includes(needle),
    ),
    artists: getArtists(serverId).filter((artist) =>
      artist.name.toLocaleLowerCase().includes(needle),
    ),
    playlists: getPlaylists(serverId).filter(
      (playlist) =>
        playlist.name.toLocaleLowerCase().includes(needle) ||
        playlist.description?.toLocaleLowerCase().includes(needle),
    ),
  };
};
