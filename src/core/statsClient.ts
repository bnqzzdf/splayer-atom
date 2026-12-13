import type { ClassicalPersonRole } from "@shared/types/library";
import type {
  DailyPlayStats,
  FavoriteEventInput,
  FormatDistributionItem,
  HourlyPlayStats,
  LibraryStats,
  PlayStatsSummary,
  RecentAlbum,
  RecentTrack,
  RecentTrackHistoryItem,
  RecentWorkHistoryItem,
  StatsApi,
  StatsSortMode,
  TopAlbum,
  TopArtist,
  TopComposerStat,
  TopPerformerStat,
  TopTrack,
  TopWorkStat,
} from "@shared/types/stats";
import { controlAssetUrl, mapTrack, toServerTrack } from "./controlAssets";
import { request } from "./controlClient";

const buildQuery = (params: Record<string, string | number | undefined>): string => {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== "") search.set(key, String(value));
  }
  const encoded = search.toString();
  return encoded ? `?${encoded}` : "";
};

const unwrapArray = <T>(payload: T[] | { data?: T[] } | null | undefined): T[] => {
  if (Array.isArray(payload)) return payload;
  if (payload && Array.isArray(payload.data)) return payload.data;
  return [];
};

const recordFavorite = (event: FavoriteEventInput): void => {
  void request("/stats/favorite", {
    method: "POST",
    body: JSON.stringify({ ...event, track: toServerTrack(event.track) }),
  }).catch(() => {});
};

export interface WebStatsClient extends StatsApi {
  getTopTracks: (limit: number, sort?: StatsSortMode) => Promise<TopTrack[]>;
  getTopAlbums: (limit: number, sort?: StatsSortMode) => Promise<TopAlbum[]>;
  getTopComposers: (limit?: number, sort?: StatsSortMode) => Promise<TopComposerStat[]>;
  getTopWorks: (limit?: number, sort?: StatsSortMode) => Promise<TopWorkStat[]>;
  getTopPerformers: (
    limit?: number,
    sort?: StatsSortMode,
    role?: ClassicalPersonRole | "all",
  ) => Promise<TopPerformerStat[]>;
  getFormatDistribution: () => Promise<FormatDistributionItem[]>;
  getRecentWorks: (limit?: number) => Promise<RecentWorkHistoryItem[]>;
  getRecentTracksDetailed: (limit?: number) => Promise<RecentTrackHistoryItem[]>;
}

export const statsClient: WebStatsClient = {
  recordFavorite,
  getStatsSummary: () => request<PlayStatsSummary>("/stats/summary"),
  getTopTracks: async (limit, sort) =>
    unwrapArray(
      await request<TopTrack[] | { data?: TopTrack[] }>(
        `/stats/top-tracks${buildQuery({ limit, sort })}`,
      ),
    ).map((item) => ({
      ...item,
      track: mapTrack(item.track),
    })),
  getRecentTracks: async (limit) =>
    unwrapArray(
      await request<RecentTrack[] | { data?: RecentTrack[] }>(`/stats/recent-tracks?limit=${limit}`),
    ).map((item) => ({
      ...item,
      track: mapTrack(item.track),
    })),
  getRecentTracksDetailed: async (limit = 100) =>
    unwrapArray(
      await request<RecentTrackHistoryItem[] | { data?: RecentTrackHistoryItem[] }>(
        `/stats/recent-tracks?limit=${limit}`,
      ),
    ).map((item) => ({
      track: mapTrack(item.track),
      playedAt: item.playedAt,
      listenedMs: item.listenedMs ?? 0,
      completed: item.completed ?? true,
    })),
  getRecentWorks: async (limit = 50) =>
    unwrapArray(
      await request<RecentWorkHistoryItem[] | { data?: RecentWorkHistoryItem[] }>(
        `/stats/recent-works?limit=${limit}`,
      ),
    ).map((item) => ({
      ...item,
      cover: controlAssetUrl(item.cover),
      tracks: (item.tracks ?? []).map(mapTrack),
    })),
  getRecentAlbums: async (limit) =>
    unwrapArray(
      await request<RecentAlbum[] | { data?: RecentAlbum[] }>(`/stats/recent-albums?limit=${limit}`),
    ).map((item) => ({
      ...item,
      track: mapTrack(item.track),
    })),
  getLibraryStats: () => request<LibraryStats>("/stats/library"),
  getPlayHistoryDaily: (days) => request<DailyPlayStats[]>(`/stats/daily?days=${days}`),
  getPlayHistoryHourly: () => request<HourlyPlayStats[]>("/stats/hourly"),
  getTopAlbums: async (limit, sort) =>
    unwrapArray(
      await request<TopAlbum[] | { data?: TopAlbum[] }>(
        `/stats/top-albums${buildQuery({ limit, sort })}`,
      ),
    ).map((item) => ({
      ...item,
      track: mapTrack(item.track),
    })),
  getTopArtists: async (limit) =>
    unwrapArray(
      await request<TopArtist[] | { data?: TopArtist[] }>(`/stats/top-artists?limit=${limit}`),
    ).map((item) => ({
      ...item,
      track: mapTrack(item.track),
    })),
  getTopComposers: async (limit = 10, sort) =>
    unwrapArray(
      await request<TopComposerStat[] | { data?: TopComposerStat[] }>(
        `/stats/top-composers${buildQuery({ limit, sort })}`,
      ),
    ).map((item) => ({
      ...item,
      cover: controlAssetUrl(item.cover),
    })),
  getTopWorks: async (limit = 10, sort) =>
    unwrapArray(
      await request<TopWorkStat[] | { data?: TopWorkStat[] }>(
        `/stats/top-works${buildQuery({ limit, sort })}`,
      ),
    ).map((item) => ({
      ...item,
      cover: controlAssetUrl(item.cover),
    })),
  getTopPerformers: async (limit = 10, sort, role) =>
    unwrapArray(
      await request<TopPerformerStat[] | { data?: TopPerformerStat[] }>(
        `/stats/top-performers${buildQuery({
          role: role && role !== "all" ? role : undefined,
          limit,
          sort,
        })}`,
      ),
    ).map((item) => ({
      ...item,
      cover: controlAssetUrl(item.cover),
    })),
  getFormatDistribution: async () =>
    unwrapArray(
      await request<FormatDistributionItem[] | { data?: FormatDistributionItem[] }>(
        "/stats/format-distribution",
      ),
    ),
};
