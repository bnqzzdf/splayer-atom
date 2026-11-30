import type { Platform } from "@shared/types/platform";
import type { Track } from "@shared/types/player";
import { neteaseCall } from "@/apis/netease";
import { qqmusicCall } from "@/apis/qqmusic";
import { qqSongToTrack, type QMSong } from "@/utils/format/qqmusic";

export interface SuggestSongItem {
  id: string;
  name: string;
  artist?: string;
  album?: string;
  source?: Platform;
  track?: Track;
}

export interface SuggestSimpleItem {
  id: string;
  name: string;
  subtitle?: string;
  source?: Platform;
}

export interface SuggestData {
  songs: SuggestSongItem[];
  albums: SuggestSimpleItem[];
  artists: SuggestSimpleItem[];
  playlists: SuggestSimpleItem[];
  platform: Platform;
}

interface NeteaseSuggestResp {
  result?: {
    songs?: Array<{
      id: number;
      name: string;
      artists?: Array<{ name: string }>;
      album?: { name: string };
    }>;
    albums?: Array<{
      id: number;
      name: string;
      artist?: { name: string };
    }>;
    artists?: Array<{ id: number; name: string }>;
    playlists?: Array<{ id: number; name: string }>;
  };
}

interface QQMusicSearchResp {
  code?: number;
  songs?: QMSong[];
}

type SuggestSections = Omit<SuggestData, "platform">;

const EMPTY_SECTIONS: SuggestSections = { songs: [], albums: [], artists: [], playlists: [] };

const emptySuggest = (platform: Platform): SuggestData => ({ ...EMPTY_SECTIONS, platform });

const neteaseSuggest = async (word: string): Promise<SuggestSections> => {
  const res = await neteaseCall<NeteaseSuggestResp>("search_suggest", {
    keywords: word,
    type: "web",
  });
  const raw = res.result ?? {};
  return {
    songs: (raw.songs ?? []).map((song) => ({
      id: String(song.id),
      name: song.name,
      artist: (song.artists ?? [])
        .map((artist) => artist.name)
        .filter(Boolean)
        .join(" / "),
      album: song.album?.name,
      source: "netease",
    })),
    albums: (raw.albums ?? []).map((album) => ({
      id: String(album.id),
      name: album.name,
      subtitle: album.artist?.name,
      source: "netease",
    })),
    artists: (raw.artists ?? []).map((artist) => ({
      id: String(artist.id),
      name: artist.name,
      source: "netease",
    })),
    playlists: (raw.playlists ?? []).map((playlist) => ({
      id: String(playlist.id),
      name: playlist.name,
      source: "netease",
    })),
  };
};

const QQ_MUSIC_SUGGEST_LIMIT = 6;

const qqmusicSuggest = async (word: string): Promise<SuggestSections> => {
  const res = await qqmusicCall<QQMusicSearchResp>("search", {
    keywords: word,
    type: 0,
    page: 1,
    limit: QQ_MUSIC_SUGGEST_LIMIT,
  });
  return {
    ...EMPTY_SECTIONS,
    songs: (res?.songs ?? []).map((song) => {
      const track = qqSongToTrack(song);
      return {
        id: track.id,
        name: track.title,
        artist: track.artists
          .map((artist) => artist.name)
          .filter(Boolean)
          .join(" / "),
        album: track.album?.name,
        source: "qqmusic",
        track,
      };
    }),
  };
};

export const getSearchSuggest = async (
  keyword: string,
  platform: Platform = "netease",
): Promise<SuggestData> => {
  const word = keyword.trim();
  if (!word) return emptySuggest(platform);
  if (platform === "netease") return { ...(await neteaseSuggest(word)), platform };
  if (platform === "qqmusic") return { ...(await qqmusicSuggest(word)), platform };
  return emptySuggest(platform);
};
