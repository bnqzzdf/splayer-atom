import { kugou as kgApi } from "@/apis/kugou";
import {
  kgAlbumToCoverItem,
  kgArtistToCoverItem,
  kgPlaylistToCoverItem,
  kgSongToTrack,
} from "@/utils/format/kugou";
import { pagedSearch } from "./paged";

const search = <T>(params: Record<string, unknown>): Promise<T> => kgApi.search<T>(params);

export const songs = pagedSearch(search, "songs", kgSongToTrack);
export const albums = pagedSearch(search, "albums", kgAlbumToCoverItem);
export const artists = pagedSearch(search, "artists", kgArtistToCoverItem);
export const playlists = pagedSearch(search, "playlists", kgPlaylistToCoverItem);
