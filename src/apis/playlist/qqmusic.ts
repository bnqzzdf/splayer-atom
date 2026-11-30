import type { Playlist, Track } from "@shared/types/player";
import { qqmusic as qmApi } from "@/apis/qqmusic";
import { qqSongsToTracks, type QMSong } from "@/utils/format/qqmusic";

interface PlaylistResponse {
  code?: number;
  message?: string;
  id?: string | number;
  name?: string;
  description?: string;
  creator?: string;
  cover?: string;
  total?: number;
  songs?: QMSong[];
}

export const fetchQQMusicPlaylist = async (
  id: string,
  fallbackName: string,
): Promise<{ playlist: Playlist; tracks: Track[] }> => {
  const body = await qmApi.song_list<PlaylistResponse>({ id });
  if (body.code !== 200) throw new Error(body.message || `QM 歌单请求失败: ${body.code}`);
  const tracks = qqSongsToTracks(body.songs);
  return {
    playlist: {
      id: String(body.id ?? id),
      name: body.name || fallbackName,
      cover: body.cover || tracks[0]?.cover,
      description: body.description,
      owner: body.creator,
      trackCount: body.total ?? tracks.length,
    },
    tracks,
  };
};

export interface QMToplistEntry {
  id: string;
  name: string;
  cover: string;
  total: number;
  playCount: number;
  updateTime: string;
  description: string;
}

export interface QMToplistGroup {
  id: string;
  name: string;
  items: QMToplistEntry[];
}

interface ToplistIndexResponse {
  code?: number;
  message?: string;
  total?: number;
  groups?: QMToplistGroup[];
}

export const fetchQQMusicToplist = async (): Promise<QMToplistGroup[]> => {
  const body = await qmApi.toplist<ToplistIndexResponse>({});
  if (body.code !== 200) throw new Error(body.message || `QM 榜单目录请求失败: ${body.code}`);
  return (body.groups ?? []).filter((group) => group.items?.length);
};

interface RankResponse {
  code?: number;
  message?: string;
  id?: string | number;
  name?: string;
  description?: string;
  cover?: string;
  updateTime?: string;
  total?: number;
  songs?: QMSong[];
}

export const fetchQQMusicRank = async (
  topid: string,
  fallbackName: string,
): Promise<{ rank: Playlist; tracks: Track[] }> => {
  const body = await qmApi.leaderboard<RankResponse>({ topid, limit: 100 });
  if (body.code !== 200) throw new Error(body.message || `QM 榜单请求失败: ${body.code}`);
  const tracks = qqSongsToTracks(body.songs);
  return {
    rank: {
      id: String(body.id ?? topid),
      name: body.name || fallbackName,
      cover: body.cover || tracks[0]?.cover,
      description: body.description,
      trackCount: body.total ?? tracks.length,
    },
    tracks,
  };
};
export interface QMHotPlaylist {
  id: string;
  name: string;
  cover: string;
  creator: string;
  description: string;
  playCount: number;
}

interface HotPlaylistsResponse {
  code?: number;
  message?: string;
  total?: number;
  playlists?: QMHotPlaylist[];
}

export const fetchQQMusicHotPlaylists = async (
  limit = 30,
  offset = 0,
): Promise<QMHotPlaylist[]> => {
  const body = await qmApi.hot_playlists<HotPlaylistsResponse>({ limit, offset });
  if (body.code !== 200) throw new Error(body.message || `QM 热门歌单请求失败: ${body.code}`);
  return body.playlists ?? [];
};

export const fetchQQMusicNewSongs = async (limit = 30, type = 5): Promise<Track[]> => {
  const body = await qmApi.new_songs<{ code?: number; message?: string; songs?: QMSong[] }>({
    limit,
    type,
  });
  if (body.code !== 200) throw new Error(body.message || `QM 新歌请求失败: ${body.code}`);
  return qqSongsToTracks(body.songs);
};

export interface QMNewAlbum {
  id: string;
  name: string;
  artist: string;
  publishTime: string;
}

interface NewAlbumsResponse {
  code?: number;
  message?: string;
  total?: number;
  albums?: QMNewAlbum[];
}

export const fetchQQMusicNewAlbums = async (
  limit = 30,
  area = 1,
  page = 1,
): Promise<QMNewAlbum[]> => {
  const body = await qmApi.new_albums<NewAlbumsResponse>({ num: limit, area, page });
  if (body.code !== 200) throw new Error(body.message || `QM 新碟请求失败: ${body.code}`);
  return body.albums ?? [];
};
