import type { Playlist, Track } from "@shared/types/player";
import { kugou as kgApi } from "@/apis/kugou";
import { kgSongsToTracks, type KGSong } from "@/utils/format/kugou";

interface KGPlaylistDetailResponse {
  code?: number;
  message?: string;
  id?: string | number;
  name?: string;
  description?: string;
  creator?: string;
  cover?: string;
  coverOriginal?: string;
  playCount?: number;
  total?: number;
  songs?: KGSong[];
}

export const fetchKugouPlaylist = async (
  id: string,
  fallbackName: string,
): Promise<{ playlist: Playlist; tracks: Track[] }> => {
  const body = await kgApi.playlist<KGPlaylistDetailResponse>({ id });
  if (body.code !== 200) throw new Error(body.message || `KG 歌单请求失败: ${body.code}`);

  const tracks = kgSongsToTracks(body.songs);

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

export interface KGRankEntry {
  id: string;
  name: string;
  cover: string;
  playCount: number;
  updateFrequency: string;
  rankType: number;
  description: string;
}

export interface KGRankGroup {
  id: string;
  name: string;
  items: KGRankEntry[];
}

interface RankListResponse {
  code?: number;
  message?: string;
  total?: number;
  groups?: KGRankGroup[];
}

export const fetchKugouRankList = async (): Promise<KGRankGroup[]> => {
  const body = await kgApi.rank_list<RankListResponse>({});
  if (body.code !== 200) throw new Error(body.message || `KG 榜单目录请求失败: ${body.code}`);
  return (body.groups ?? []).filter((group) => group.items?.length);
};

interface RankDetailResponse {
  code?: number;
  message?: string;
  id?: string | number;
  name?: string;
  description?: string;
  cover?: string;
  coverOriginal?: string;
  total?: number;
  songs?: KGSong[];
}

export const fetchKugouRank = async (
  rankid: string,
  fallbackName: string,
): Promise<{ rank: Playlist; tracks: Track[] }> => {
  const body = await kgApi.rank_detail<RankDetailResponse>({ rankid, limit: 200 });
  if (body.code !== 200) throw new Error(body.message || `KG 榜单请求失败: ${body.code}`);

  const tracks = kgSongsToTracks(body.songs);

  return {
    rank: {
      id: String(body.id ?? rankid),
      name: body.name || fallbackName,
      cover: body.cover || tracks[0]?.cover,
      description: body.description,
      trackCount: body.total ?? tracks.length,
    },
    tracks,
  };
};
export interface KGHotPlaylist {
  id: string;
  name: string;
  cover: string;
  coverOriginal: string;
  creator: string;
  description: string;
  playCount: number;
  trackCount: number;
  publishTime: string;
}

interface HotPlaylistsResponse {
  code?: number;
  message?: string;
  page?: number;
  total?: number;
  hasNext?: boolean;
  playlists?: KGHotPlaylist[];
}

export const fetchKugouHotPlaylists = async (
  page = 1,
  limit?: number,
): Promise<KGHotPlaylist[]> => {
  const body = await kgApi.hot_playlists<HotPlaylistsResponse>(limit ? { page, limit } : { page });
  if (body.code !== 200) throw new Error(body.message || `KG 精选歌单请求失败: ${body.code}`);
  return body.playlists ?? [];
};

export const fetchKugouNewSongs = async (limit?: number, type = 1): Promise<Track[]> => {
  const body = await kgApi.new_songs<{ code?: number; message?: string; songs?: KGSong[] }>(
    limit ? { limit, type } : { type },
  );
  if (body.code !== 200) throw new Error(body.message || `KG 新歌请求失败: ${body.code}`);
  return kgSongsToTracks(body.songs);
};

export interface KGHotArtist {
  id: string;
  name: string;
  cover: string;
  coverOriginal: string;
  fansCount: number;
  songCount: number;
  albumCount: number;
}

interface HotArtistsResponse {
  code?: number;
  message?: string;
  page?: number;
  total?: number;
  artists?: KGHotArtist[];
}

export const fetchKugouHotArtists = async (limit = 30, type = 1): Promise<KGHotArtist[]> => {
  const body = await kgApi.hot_artists<HotArtistsResponse>({ page: 1, limit, type });
  if (body.code !== 200) throw new Error(body.message || `KG 热门歌手请求失败: ${body.code}`);
  return body.artists ?? [];
};
