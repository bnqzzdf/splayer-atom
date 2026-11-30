import { qqmusic as qmApi } from "@/apis/qqmusic";
import {
  qqAlbumToCoverItem,
  qqArtistToCoverItem,
  qqPlaylistToCoverItem,
  qqSongToTrack,
} from "@/utils/format/qqmusic";
import { pagedSearch } from "./paged";

const search = <T>(params: Record<string, unknown>): Promise<T> => qmApi.search<T>(params);

export const songs = pagedSearch(search, "songs", qqSongToTrack);
export const albums = pagedSearch(search, "albums", qqAlbumToCoverItem);
// QQ 音乐歌手接口在每页超过 30 条时返回空结果。
export const artists = pagedSearch(search, "artists", qqArtistToCoverItem, 30);
export const playlists = pagedSearch(search, "playlists", qqPlaylistToCoverItem);
