import type {
  DailyPlayStats,
  FavoriteEventInput,
  HourlyPlayStats,
  LibraryStats,
  PlayStatsSummary,
  RecentAlbum,
  RecentTrack,
  StatsApi,
  TopAlbum,
  TopArtist,
  TopTrack,
} from "@shared/types/stats";
import { mapTrack, toServerTrack } from "./controlAssets";
import { request } from "./controlClient";

const recordFavorite = (event: FavoriteEventInput): void => {
  void request("/stats/favorite", {
    method: "POST",
    body: JSON.stringify({ ...event, track: toServerTrack(event.track) }),
  }).catch(() => {});
};

export const statsClient: StatsApi = {
  recordFavorite,
  getStatsSummary: () => request<PlayStatsSummary>("/stats/summary"),
  getTopTracks: async (limit) =>
    (await request<TopTrack[]>(`/stats/top-tracks?limit=${limit}`)).map((item) => ({
      ...item,
      track: mapTrack(item.track),
    })),
  getRecentTracks: async (limit) =>
    (await request<RecentTrack[]>(`/stats/recent-tracks?limit=${limit}`)).map((item) => ({
      ...item,
      track: mapTrack(item.track),
    })),
  getRecentAlbums: async (limit) =>
    (await request<RecentAlbum[]>(`/stats/recent-albums?limit=${limit}`)).map((item) => ({
      ...item,
      track: mapTrack(item.track),
    })),
  getLibraryStats: () => request<LibraryStats>("/stats/library"),
  getPlayHistoryDaily: (days) => request<DailyPlayStats[]>(`/stats/daily?days=${days}`),
  getPlayHistoryHourly: () => request<HourlyPlayStats[]>("/stats/hourly"),
  getTopAlbums: async (limit) =>
    (await request<TopAlbum[]>(`/stats/top-albums?limit=${limit}`)).map((item) => ({
      ...item,
      track: mapTrack(item.track),
    })),
  getTopArtists: async (limit) =>
    (await request<TopArtist[]>(`/stats/top-artists?limit=${limit}`)).map((item) => ({
      ...item,
      track: mapTrack(item.track),
    })),
};
