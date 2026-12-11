import type { CoverItem } from "@/types/artist";
import type { Track } from "@shared/types/player";
import { resolveQobuzCover } from "@/utils/format/qobuz";
import { resolveTidalCover } from "@/utils/format/tidal";
import { qqAlbumCover } from "@/utils/format/qqmusic";
import {
  navigateToAlbum,
  navigateToArtist,
  navigateToPlaylist,
  navigateToRank,
} from "@/utils/navigate";

export type Platform = "qobuz" | "tidal" | "qqmusic" | "kugou" | "netease";

export const ALL_PLATFORMS: Platform[] = ["qqmusic", "qobuz", "tidal", "kugou", "netease"];

export const PLATFORM_LABELS: Record<Platform, string> = {
  qobuz: "Qobuz",
  tidal: "TIDAL",
  qqmusic: "QQ",
  kugou: "酷狗",
  netease: "网易",
};

export interface HomeItem {
  id: string;
  title: string;
  subtitle?: string;
  image?: string;
  badge?: string;
  kind: "album" | "playlist" | "track" | "artist" | "tag" | "rank";
}

export interface SectionMore {
  platform: Platform;
  section: string;
  genre?: string;
  path?: string;
  moduleType?: string;
  shelf?: string;
  tab?: string;
}

export interface SectionTab {
  value: string;
  labelKey: string;
}

export const SHELF_TABS: Record<string, SectionTab[]> = {
  "qm-new-songs": [
    { value: "5", labelKey: "platformHome.region.latest" },
    { value: "1", labelKey: "platformHome.region.mainland" },
    { value: "6", labelKey: "platformHome.region.hktw" },
    { value: "2", labelKey: "platformHome.region.western" },
    { value: "4", labelKey: "platformHome.region.korea" },
    { value: "3", labelKey: "platformHome.region.japan" },
  ],
  "qm-new-albums": [
    { value: "1", labelKey: "platformHome.region.mainland" },
    { value: "2", labelKey: "platformHome.region.hktw" },
    { value: "3", labelKey: "platformHome.region.western" },
    { value: "4", labelKey: "platformHome.region.korea" },
    { value: "5", labelKey: "platformHome.region.japan" },
  ],
  "kg-new-songs": [
    { value: "1", labelKey: "platformHome.region.chinese" },
    { value: "2", labelKey: "platformHome.region.western" },
    { value: "4", labelKey: "platformHome.region.korea" },
    { value: "5", labelKey: "platformHome.region.japan" },
  ],
  "kg-hot-artists": [
    { value: "1", labelKey: "platformHome.region.chinese" },
    { value: "2", labelKey: "platformHome.region.western" },
    { value: "6", labelKey: "platformHome.region.korea" },
    { value: "5", labelKey: "platformHome.region.japan" },
  ],
  "ncm-new-albums": [
    { value: "ALL", labelKey: "platformHome.region.all" },
    { value: "ZH", labelKey: "platformHome.region.chinese" },
    { value: "EA", labelKey: "platformHome.region.western" },
    { value: "KR", labelKey: "platformHome.region.korea" },
    { value: "JP", labelKey: "platformHome.region.japan" },
  ],
  "ncm-hot-artists": [
    { value: "-1", labelKey: "platformHome.region.all" },
    { value: "7", labelKey: "platformHome.region.chinese" },
    { value: "96", labelKey: "platformHome.region.western" },
    { value: "16", labelKey: "platformHome.region.korea" },
    { value: "8", labelKey: "platformHome.region.japan" },
  ],
};

export const shelfDefaultTab = (shelf: string): string | undefined => SHELF_TABS[shelf]?.[0]?.value;

export interface HomeSection {
  key: string;
  title: string;
  variant: "cards" | "tags";
  items: HomeItem[];
  more?: SectionMore;
  tabs?: SectionTab[];
  activeTab?: string;
  group?: string;
}


export const asArray = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
export const asRecord = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};

export const str = (value: unknown): string | undefined => {
  if (typeof value === "string" && value.trim()) return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return undefined;
};

const num = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isFinite(value) ? value : undefined;


export const qobuzAudioBadge = (raw: unknown): string | undefined => {
  const info = asRecord(asRecord(raw).audio_info);
  const depth = num(info.maximum_bit_depth);
  const rate = num(info.maximum_sampling_rate);
  if (depth === undefined && rate === undefined) return undefined;
  return (depth ?? 0) > 16 || (rate ?? 0) > 48 ? "Hi-Res" : undefined;
};

export const tidalAudioBadge = (raw: unknown): string | undefined => {
  const item = asRecord(raw);
  const tags = asArray(asRecord(item.mediaMetadata).tags).map((tag) => String(tag).toUpperCase());
  if (tags.includes("DOLBY_ATMOS")) return "Atmos";
  if (tags.includes("HIRES_LOSSLESS")) return "Hi-Res";
  if (str(item.audioQuality)?.toUpperCase() === "HI_RES_LOSSLESS") return "Hi-Res";
  return undefined;
};


export const toQobuzItem = (raw: unknown): HomeItem | null => {
  const item = asRecord(raw);
  const id = str(item.id);
  const title = str(item.title) ?? str(item.name);
  if (!id || !title) return null;
  const artists = asArray(item.artists)
    .map((a) => str(asRecord(a).name))
    .filter(Boolean)
    .join(", ");
  const image = resolveQobuzCover(item, 300);
  const isTag =
    !image && item.track_count == null && item.tracks_count == null && item.slug != null;
  return {
    id,
    title,
    subtitle: artists || str(item.description)?.slice(0, 48),
    image,
    badge: qobuzAudioBadge(item),
    kind: isTag ? "tag" : item.track_count != null ? "album" : "playlist",
  };
};

export const toTidalItem = (raw: unknown, moduleType: string): HomeItem | null => {
  const item = asRecord(raw);
  const id = str(item.id) ?? str(item.uuid);
  const title = str(item.title) ?? str(item.name);
  if (!id || !title) return null;
  const artists =
    asArray(item.artists)
      .map((a) => str(asRecord(a).name))
      .filter(Boolean)
      .join(", ") ||
    asArray(item.creators)
      .map((c) => str(asRecord(c).name))
      .filter(Boolean)
      .join(", ");
  const albumCover = str(asRecord(item.album).cover);
  const kind: HomeItem["kind"] =
    moduleType === "ALBUM_LIST"
      ? "album"
      : moduleType === "TRACK_LIST" || moduleType === "VIDEO_LIST"
        ? "track"
        : moduleType === "ARTIST_LIST"
          ? "artist"
          : "playlist";
  const targetId = kind === "track" ? (str(asRecord(item.album).id) ?? id) : id;
  const targetKind: HomeItem["kind"] = kind === "track" ? "album" : kind;
  return {
    id: targetId,
    title,
    subtitle: artists || undefined,
    image: resolveTidalCover({
      squareImage: item.squareImage as never,
      image: item.image as never,
      cover: (item.cover ?? albumCover) as never,
    }),
    badge: tidalAudioBadge(item),
    kind: targetKind,
  };
};


const QOBUZ_SECTION_ENDPOINTS: Record<string, string> = {
  album_of_the_week: "albumOfTheWeek",
  ideal_discography: "idealDiscography",
  most_streamed: "mostStreamed",
  new_releases: "newReleases",
  playlists: "playlists",
  press_awards: "pressAward",
  qobuzissims: "qobuzissims",
};

export const qobuzSectionEndpoint = (key: string): string | undefined =>
  QOBUZ_SECTION_ENDPOINTS[key];

export const qobuzSectionTitle = (key: string): string => {
  const map: Record<string, string> = {
    album_of_the_week: "本周专辑",
    new_releases: "新发行",
    recent_releases: "近期发行",
    most_streamed: "最常播放",
    playlists: "推荐歌单",
    playlists_tags: "歌单标签",
    ideal_discography: "理想唱片",
    press_awards: "媒体推荐",
    qobuzissims: "Qobuzissims",
    banners: "焦点",
  };
  return map[key] ?? key;
};

export const tidalModulePath = (pagedList: unknown): string | undefined => {
  const path = str(asRecord(pagedList).dataApiPath);
  if (!path) return undefined;
  const stripped = path.replace(/^pages\//, "");
  return stripped.includes("/") ? stripped : undefined;
};


export const trackToAlbumItem = (track: Track): HomeItem => {
  const albumId = track.album?.id;
  return {
    id: albumId ?? track.id,
    title: track.title,
    subtitle: track.artists?.map((artist) => artist.name).join(", ") || undefined,
    image: track.cover,
    kind: "album",
  };
};

export const qmNewAlbumToItem = (album: {
  id: string;
  name: string;
  artist?: string;
  publishTime?: string;
}): HomeItem => ({
  id: album.id,
  title: album.name,
  subtitle: album.artist || album.publishTime || undefined,
  image: qqAlbumCover(album.id),
  kind: "album",
});

export const kgHotArtistToItem = (artist: {
  id: string;
  name: string;
  cover?: string;
}): HomeItem => ({
  id: artist.id,
  title: artist.name,
  image: artist.cover || undefined,
  kind: "artist",
});

export const coverToNeteaseItem = (
  cover: CoverItem,
  kind: "album" | "artist" | "playlist",
): HomeItem => ({
  id: cover.id,
  title: cover.title,
  subtitle: cover.subtitle || undefined,
  image: cover.cover,
  kind,
});

export const ncmToplistToItem = (entry: {
  id: string;
  name: string;
  cover?: string;
  updateFrequency?: string;
  trackCount?: number;
}): HomeItem => ({
  id: entry.id,
  title: entry.name,
  subtitle:
    [entry.trackCount ? `${entry.trackCount} 首` : "", entry.updateFrequency]
      .filter(Boolean)
      .join(" · ") || undefined,
  image: entry.cover || undefined,
  kind: "rank",
});


export const homeItemToCoverItem = (item: HomeItem): CoverItem => ({
  id: item.id,
  title: item.title,
  cover: item.image,
  subtitle: item.subtitle,
  trackCount: 0,
  badge: item.badge,
});

export const openPlatformHomeItem = (item: HomeItem, platform: Platform): void => {
  if (item.kind === "tag") return;
  if (item.kind === "album") {
    navigateToAlbum(item.title, { source: platform, albumId: item.id });
  } else if (item.kind === "artist") {
    navigateToArtist(item.title, { source: platform, artistId: item.id });
  } else if (item.kind === "rank") {
    navigateToRank(item.id, { source: platform, name: item.title });
  } else {
    navigateToPlaylist(item.id, { source: platform, name: item.title });
  }
};
