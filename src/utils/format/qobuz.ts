
import type { Album, Artist, AudioQuality, Playlist, Track } from "@shared/types/player";
import type { CoverItem } from "@/types/artist";
import { coverSizePair } from "../streamingSettings";
import { coreApiOrigin } from "../../core/controlClient";

const QOBUZ_IMG_HOST_RE = /(^|\.)qobuz\.com$/i;
const proxyQobuzImage = (url: string | undefined | null): string | undefined => {
  if (!url) return undefined;
  try {
    const u = new URL(url);
    if ((u.protocol === "http:" || u.protocol === "https:") && QOBUZ_IMG_HOST_RE.test(u.hostname)) {
      return `${coreApiOrigin}/api/proxy/image?url=${encodeURIComponent(url)}`;
    }
  } catch {
  }
  return url;
};

const withCoverSize = (url: string | undefined | null, size = 600): string | undefined => {
  if (!url) return undefined;
  const sized = url.replace(/_\d+\.(jpg|jpeg|png|webp)$/i, `_${size}.$1`) || url;
  return proxyQobuzImage(sized) ?? sized;
};


interface QobuzImage {
  large?: string;
  small?: string;
  thumbnail?: string;
}

interface QobuzPerformer {
  id?: number | string;
  name?: string;
}

interface QobuzAlbumRef {
  id?: number | string;
  title?: string;
  image?: QobuzImage;
  artist?: QobuzPerformer;
}

interface QobuzTrack {
  id: number | string;
  title?: string;
  version?: string;
  duration?: number;
  performer?: QobuzPerformer;
  album?: QobuzAlbumRef;
  maximum_bit_depth?: number;
  maximum_sampling_rate?: number;
  streamable?: boolean;
  isrc?: string;
  track_number?: number;
  media_number?: number;
  disc_number?: number;
}

interface QobuzAlbum {
  id: number | string;
  title?: string;
  artist?: QobuzPerformer;
  image?: QobuzImage;
  tracks_count?: number;
  release_date?: string;
  description?: string;
  tracks?: { items?: QobuzTrack[] };
}

interface QobuzArtist {
  id: number | string;
  name?: string;
  picture?: string;
  image?: {
    small?: string;
    medium?: string;
    large?: string;
    extralarge?: string;
    mega?: string;
  };
  album_count?: number;
  biography?: string;
}

interface QobuzPlaylist {
  id: number | string;
  name?: string;
  title?: string;
  image?: QobuzImage;
  images300?: string[];
  images150?: string[];
  images?: string[];
  tracks_count?: number;
  owner?: { name?: string; id?: number | string };
  description?: string;
  tracks?: { items?: QobuzTrack[] };
}


const pickQuality = (track: QobuzTrack): AudioQuality | undefined => {
  const bitDepth = track.maximum_bit_depth ?? 16;
  const sampleRate = (track.maximum_sampling_rate ?? 44.1) * 1000;
  if (bitDepth > 16 || sampleRate >= 96000) {
    return {
      codec: "flac",
      sampleRate,
      bitsPerSample: bitDepth,
      bitRate: 0,
      channels: 2,
    };
  }
  if (bitDepth === 16) {
    return {
      codec: "flac",
      sampleRate: 44100,
      bitsPerSample: 16,
      bitRate: 0,
      channels: 2,
    };
  }
  return undefined;
};

export const songToTrack = (track: QobuzTrack): Track => {
  const album = track.album;
  const cover = album?.image?.large ?? album?.image?.small;
  const coverOriginal = withCoverSize(cover, coverSizePair("qobuz").large);
  const performer = track.performer ?? album?.artist;
  const title = track.version ? `${track.title ?? ""} (${track.version})` : (track.title ?? "");
  return {
    id: String(track.id),
    source: "qobuz",
    title,
    artists: performer?.name
      ? [{ id: performer.id != null ? String(performer.id) : undefined, name: performer.name }]
      : [],
    album: album
      ? {
          id: String(album.id ?? ""),
          name: album.title ?? "",
          cover: withCoverSize(cover, coverSizePair("qobuz").small),
          artist: album.artist?.name,
        }
      : undefined,
    duration: (track.duration ?? 0) * 1000,
    cover: withCoverSize(cover, coverSizePair("qobuz").small),
    coverOriginal,
    quality: pickQuality(track),
    track: track.track_number,
    disc: track.media_number ?? track.disc_number,
  };
};

export const songsToTracks = (tracks: QobuzTrack[] | undefined | null): Track[] =>
  tracks?.map(songToTrack) ?? [];

export const qobuzTrackToTrack = songToTrack;

export const toAlbum = (raw: QobuzAlbum): Album => ({
  id: String(raw.id),
  name: raw.title ?? "",
  cover: albumToCover(raw).cover,
  artist: raw.artist?.name,
  trackCount: raw.tracks_count,
  year: raw.release_date ? new Date(raw.release_date).getFullYear() : undefined,
});

export const albumToCover = (album: QobuzAlbum): CoverItem => ({
  id: String(album.id),
  title: album.title ?? "",
  cover: withCoverSize(album.image?.large ?? album.image?.small, coverSizePair("qobuz").small),
  subtitle: album.artist?.name ?? "",
  trackCount: album.tracks_count ?? 0,
});

const artistAvatarUrl = (raw: QobuzArtist, size = 300): string | undefined => {
  const img = raw.image;
  const url =
    img?.mega ?? img?.extralarge ?? img?.large ?? img?.medium ?? img?.small ?? raw.picture;
  return withCoverSize(url, size);
};

export const toArtist = (raw: QobuzArtist): Artist => ({
  id: String(raw.id),
  name: raw.name ?? "",
  avatar: artistAvatarUrl(raw, coverSizePair("qobuz").small),
  albumCount: raw.album_count,
});

export const artistToCover = (artist: QobuzArtist): CoverItem => ({
  id: String(artist.id),
  title: artist.name ?? "",
  cover: artistAvatarUrl(artist, coverSizePair("qobuz").small),
  subtitle: "",
  trackCount: artist.album_count ?? 0,
});

const playlistCoverUrl = (raw: QobuzPlaylist, size = 300): string | undefined => {
  const arr = raw.images300?.[0] || raw.images150?.[0] || raw.images?.[0];
  if (arr) return withCoverSize(arr, size);
  const viaCovers = (raw.image as { covers?: string[] } | undefined)?.covers?.[0];
  return withCoverSize(viaCovers ?? raw.image?.large ?? raw.image?.small, size);
};

export const resolveQobuzCover = (raw: unknown, size = 300): string | undefined => {
  const item = (typeof raw === "object" && raw !== null ? raw : {}) as QobuzPlaylist;
  const image = (item.image ?? {}) as QobuzImage & { covers?: string[] };
  const direct =
    item.images300?.[0] || item.images150?.[0] || item.images?.[0] || image.covers?.[0];
  if (typeof direct === "string" && direct) return withCoverSize(direct, size);
  return withCoverSize(image.large ?? image.small ?? image.thumbnail, size);
};

export const toPlaylist = (raw: QobuzPlaylist): Playlist => ({
  id: String(raw.id),
  name: raw.name ?? raw.title ?? "",
  cover: playlistCoverUrl(raw, coverSizePair("qobuz").small),
  description: raw.description,
  trackCount: raw.tracks_count,
  owner: raw.owner?.name,
});

export const playlistToCover = (playlist: QobuzPlaylist): CoverItem => ({
  id: String(playlist.id),
  title: playlist.name ?? playlist.title ?? "",
  cover: playlistCoverUrl(playlist, coverSizePair("qobuz").small),
  subtitle: playlist.owner?.name ?? "",
  trackCount: playlist.tracks_count ?? 0,
});

export type {
  QobuzTrack,
  QobuzAlbum,
  QobuzArtist,
  QobuzPlaylist,
  QobuzImage,
  QobuzPerformer,
  QobuzAlbumRef,
};
