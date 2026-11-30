import type { StreamingLibrarySnapshot, StreamingSearchResult } from "@shared/types/streaming";
import {
  getAlbums,
  getArtists,
  getPlaylists,
  getTracks,
  searchTracks,
} from "@main/database/streaming";

/**
 * 读取一个服务器当前已经写入 SQLite 的完整媒体快照
 * @param serverId - 服务器 ID
 * @returns 完整媒体库快照
 */
export const getLibrarySnapshot = (serverId: string): StreamingLibrarySnapshot => ({
  songs: getTracks(serverId),
  albums: getAlbums(serverId),
  artists: getArtists(serverId),
  playlists: getPlaylists(serverId),
});

/**
 * 在 SQLite 快照中搜索歌曲、专辑、歌手和歌单
 * @param serverId - 服务器 ID
 * @param query - 搜索词
 * @returns 聚合搜索结果
 */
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
