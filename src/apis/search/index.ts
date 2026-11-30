import type { Track } from "@shared/types/player";
import type { CoverItem } from "@/types/artist";
import type { Platform } from "@shared/types/platform";
import * as netease from "./netease";
import * as qqmusic from "./qqmusic";
import * as kugou from "./kugou";
import * as qobuz from "./qobuz";
import * as tidal from "./tidal";

export interface SearchResult<T> {
  items: T[];
  total: number;
  hasMore: boolean;
}

const providers = { netease, qqmusic, kugou, qobuz, tidal };

const getProvider = (platform: Platform, category: string) => {
  if (Object.hasOwn(providers, platform)) return providers[platform];
  throw new Error(`Search not yet supported: ${platform}.${category}`);
};

export const searchSongs = (
  platform: Platform,
  keyword: string,
  offset: number,
  limit: number,
): Promise<SearchResult<Track>> => getProvider(platform, "songs").songs(keyword, offset, limit);

export const searchAlbums = (
  platform: Platform,
  keyword: string,
  offset: number,
  limit: number,
): Promise<SearchResult<CoverItem>> =>
  getProvider(platform, "albums").albums(keyword, offset, limit);

export const searchArtists = (
  platform: Platform,
  keyword: string,
  offset: number,
  limit: number,
): Promise<SearchResult<CoverItem>> =>
  getProvider(platform, "artists").artists(keyword, offset, limit);

export const searchPlaylists = (
  platform: Platform,
  keyword: string,
  offset: number,
  limit: number,
): Promise<SearchResult<CoverItem>> =>
  getProvider(platform, "playlists").playlists(keyword, offset, limit);
