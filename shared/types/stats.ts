
import type { Artist, Track } from "./player";
import type { AudioFormatBucket, ClassicalPersonRole } from "./library";

export type StatsSortMode = "duration" | "plays";

export interface PlayEventInput {
  track: Track;
  startedAt: number;
  listenedMs: number;
  completed?: boolean;
}

export interface TopComposerStat {
  composerId?: string;
  name: string;
  playCount: number;
  completedCount: number;
  listenedMs: number;
  workCount: number;
  cover?: string;
}

export interface TopWorkStat {
  workId?: string;
  title: string;
  composer?: string;
  catalogNumber?: string;
  playCount: number;
  completedCount: number;
  listenedMs: number;
  cover?: string;
}

export interface TopPerformerStat {
  performerId?: string;
  name: string;
  role: ClassicalPersonRole;
  playCount: number;
  completedCount: number;
  listenedMs: number;
  cover?: string;
}

export interface FormatDistributionItem {
  bucket: AudioFormatBucket;
  trackCount: number;
  playCount: number;
  listenedMs: number;
}

export interface RecentWorkHistoryItem {
  id: string;
  workId?: string;
  workTitle: string;
  composer?: string;
  albumId?: string;
  albumName?: string;
  cover?: string;
  conductor?: string;
  lastPlayedAt: number;
  listenedMs: number;
  trackCount: number;
  tracks: Track[];
}

export interface RecentTrackHistoryItem {
  track: Track;
  playedAt: number;
  listenedMs: number;
  completed: boolean;
}

export interface FavoriteEventInput {
  track: Track;
  action: "add" | "remove";
}

export interface PlayStatsSummary {
  todayListenedMs: number;
  weekListenedMs: number;
  lastWeekListenedMs: number;
  totalListenedMs: number;
  weekPlayCount: number;
  totalPlayCount: number;
  weekFavoriteAdds: number;
  streakDays: number;
}

export interface TopTrack {
  track: Track;
  playCount: number;
}

export interface RecentTrack {
  track: Track;
  playedAt: number;
}

export interface RecentAlbum {
  track: Track;
  playedAt: number;
}

export interface LibraryStats {
  trackCount: number;
  albumCount: number;
  artistCount: number;
  totalDurationMs: number;
  totalFileSize: number;
  codecs: { codec: string; count: number }[];
}

export interface DailyPlayStats {
  day: string;
  playCount: number;
}

export interface HourlyPlayStats {
  hour: number;
  playCount: number;
}

export interface TopAlbum {
  track: Track;
  playCount: number;
}

export interface TopArtist {
  artist: Artist;
  track: Track;
  playCount: number;
}

export interface StatsApi {
  recordFavorite: (event: FavoriteEventInput) => void;
  getStatsSummary: () => Promise<PlayStatsSummary>;
  getTopTracks: (limit: number) => Promise<TopTrack[]>;
  getRecentTracks: (limit: number) => Promise<RecentTrack[]>;
  getRecentAlbums: (limit: number) => Promise<RecentAlbum[]>;
  getLibraryStats: () => Promise<LibraryStats>;
  getPlayHistoryDaily: (days: number) => Promise<DailyPlayStats[]>;
  getPlayHistoryHourly: () => Promise<HourlyPlayStats[]>;
  getTopAlbums: (limit: number) => Promise<TopAlbum[]>;
  getTopArtists: (limit: number) => Promise<TopArtist[]>;
  getTopComposers?: (limit: number, sort?: StatsSortMode) => Promise<TopComposerStat[]>;
  getTopWorks?: (limit: number, sort?: StatsSortMode) => Promise<TopWorkStat[]>;
  getTopPerformers?: (
    limit: number,
    sort?: StatsSortMode,
    role?: ClassicalPersonRole,
  ) => Promise<TopPerformerStat[]>;
  getFormatDistribution?: () => Promise<FormatDistributionItem[]>;
  getRecentWorks?: (limit: number) => Promise<RecentWorkHistoryItem[]>;
  getRecentTracksDetailed?: (limit: number) => Promise<RecentTrackHistoryItem[]>;
}
