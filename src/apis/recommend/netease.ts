import type { Track } from "@shared/types/player";
import type { CoverItem } from "@/types/artist";
import type { NeteaseSong } from "@/types/netease";
import { netease as neteaseApi } from "@/apis/netease";
import { songsToTracks, withPicSize, toPlaylist, toArtist, toAlbum } from "@/utils/format/netease";
import { playlistToCoverItem, artistToCoverItem, albumToCoverItem } from "@/utils/format/coverItem";

export const fetchDailySongs = async (): Promise<Track[]> => {
  const body = await neteaseApi.recommend_songs({ timestamp: Date.now() });
  return songsToTracks(body?.data?.dailySongs);
};

export const fetchHeartModeList = async (seedId: string, playlistId: string): Promise<Track[]> => {
  const body = await neteaseApi.playmode_intelligence<{ data?: { songInfo: NeteaseSong }[] }>({
    id: seedId,
    pid: playlistId,
  });
  return songsToTracks((body?.data ?? []).map((item) => item.songInfo));
};

const HOME_GRID_LIMIT = 12;
const PERSONALIZED_FETCH_LIMIT = 20;

interface RawRecommendPlaylist {
  id: number | string;
  name: string;
  picUrl?: string;
  copywriter?: string;
  trackCount?: number;
}

const playlistToCover = (raw: RawRecommendPlaylist): CoverItem => ({
  id: String(raw.id),
  title: raw.name,
  cover: withPicSize(raw.picUrl),
  subtitle: raw.copywriter || undefined,
  trackCount: raw.trackCount ?? 0,
});

export const fetchRecommendPlaylists = async (loggedIn: boolean): Promise<CoverItem[]> => {
  const list = loggedIn
    ? ((await neteaseApi.recommend_resource<{ recommend?: RawRecommendPlaylist[] }>())?.recommend ??
      [])
    : ((
        await neteaseApi.personalized<{ result?: RawRecommendPlaylist[] }>({
          limit: PERSONALIZED_FETCH_LIMIT,
        })
      )?.result ?? []);
  return list
    .filter((raw) => !raw.name.includes("雷达"))
    .slice(0, HOME_GRID_LIMIT)
    .map(playlistToCover);
};

const RADAR_PLAYLIST_IDS = [
  "3136952023",
  "8402996200",
  "5320167908",
  "5327906368",
  "5362359247",
  "5300458264",
  "5341776086",
];

export const fetchRadarPlaylists = async (): Promise<CoverItem[]> => {
  const results = await Promise.allSettled(
    RADAR_PLAYLIST_IDS.map((id) => neteaseApi.playlist_detail({ id })),
  );
  const covers: CoverItem[] = [];
  for (const result of results) {
    if (result.status === "fulfilled" && result.value?.playlist) {
      covers.push(playlistToCoverItem(toPlaylist(result.value.playlist)));
    }
  }
  return covers;
};

export const fetchArtists = async (): Promise<CoverItem[]> => {
  const body = await neteaseApi.top_artists<{ artists?: unknown[] }>({ limit: HOME_GRID_LIMIT });
  return (body?.artists ?? []).map((raw) => artistToCoverItem(toArtist(raw)));
};

export const fetchNewAlbums = async (): Promise<CoverItem[]> => {
  const body = await neteaseApi.album_new<{ albums?: unknown[] }>({ limit: HOME_GRID_LIMIT });
  return (body?.albums ?? []).map((raw) => albumToCoverItem(toAlbum(raw)));
};
