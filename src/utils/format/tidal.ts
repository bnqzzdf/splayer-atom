import type { Track, AudioQuality, Artist, Album, Playlist } from "@shared/types/player";
import type { CoverItem } from "@/types/artist";
import { coverSizePair } from "../streamingSettings";
import { coreApiOrigin } from "../../core/controlClient";

const TIDAL_IMG_HOST_RE = /(^|\.)tidal\.com$/i;
const proxyTidalImage = (url: string | undefined | null): string | undefined => {
  if (!url) return undefined;
  try {
    const u = new URL(url);
    if ((u.protocol === "http:" || u.protocol === "https:") && TIDAL_IMG_HOST_RE.test(u.hostname)) {
      return `${coreApiOrigin}/api/proxy/image?url=${encodeURIComponent(url)}`;
    }
  } catch {
  }
  return url;
};

const buildTidalCover = (coverId: TidalImageField, size = 640): string | undefined => {
  if (!coverId) return undefined;
  if (typeof coverId === "string") {
    if (coverId.startsWith("http")) {
      return coverId.replace(/\d+x\d+/, size + "x" + size);
    }
    const path = coverId.replace(/-/g, "/");
    return "https://resources.tidal.com/images/" + path + "/" + size + "x" + size + ".jpg";
  }
  if (typeof coverId === "object" && !Array.isArray(coverId)) {
    const obj = coverId as {
      href?: string;
      small?: string;
      medium?: string;
      large?: string;
      url?: string;
    };
    const raw = obj.href || obj.large || obj.medium || obj.small || obj.url;
    return raw ? buildTidalCover(raw, size) : undefined;
  }
  if (Array.isArray(coverId) && coverId.length > 0) {
    const first = coverId[0] as { url?: string; href?: string };
    const raw = first?.url || first?.href;
    return raw ? buildTidalCover(raw, size) : undefined;
  }
  return undefined;
};

export const tidalCoverUrl = (coverId: TidalImageField, size = 640): string | undefined => {
  const raw = buildTidalCover(coverId, size);
  return raw ? proxyTidalImage(raw) : undefined;
};

export const resolveTidalCover = (
  fields: {
    squareImage?: TidalImageField;
    image?: TidalImageField;
    imageCover?: TidalImageField;
    cover?: TidalImageField;
    picture?: TidalImageField;
  },
  size = 640,
): string | undefined => {
  const { squareImage, image, imageCover, cover, picture } = fields;
  return (
    tidalCoverUrl(squareImage, size) ||
    tidalCoverUrl(image, size) ||
    tidalCoverUrl(imageCover, size) ||
    tidalCoverUrl(cover, size) ||
    tidalCoverUrl(picture, size)
  );
};


interface TidalArtistRef {
  id?: number | string;
  name?: string;
}

type TidalImageField =
  | string
  | { href?: string; small?: string; medium?: string; large?: string }
  | Array<{ url?: string; href?: string }>
  | undefined
  | null;

interface TidalAlbumRef {
  id?: number | string;
  title?: string;
  cover?: TidalImageField;
  image?: TidalImageField;
  imageCover?: TidalImageField;
  artist?: TidalArtistRef | string;
  artists?: TidalArtistRef[];
}

interface TidalTrack {
  id: number | string;
  title?: string;
  duration?: number;
  artist?: TidalArtistRef | string;
  artists?: TidalArtistRef[];
  album?: TidalAlbumRef;
  cover?: TidalImageField;
  image?: TidalImageField;
  imageCover?: TidalImageField;
  trackNumber?: number;
  volumeNumber?: number;
  discNumber?: number;
  audioQuality?: string;
  audioModes?: string[];
  mediaMetadata?: { tags?: string[] };
  version?: string;
  isrc?: string;
  popularity?: number;
}

interface TidalAlbum {
  id: number | string;
  title?: string;
  artist?: TidalArtistRef | string;
  artists?: TidalArtistRef[];
  cover?: TidalImageField;
  image?: TidalImageField;
  imageCover?: TidalImageField;
  squareImage?: TidalImageField;
  numberOfTracks?: number;
  numberOfVolumes?: number;
  releaseDate?: string;
  description?: string;
  items?: TidalTrack[];
}

interface TidalArtist {
  id: number | string;
  name?: string;
  picture?: TidalImageField;
  cover?: TidalImageField;
  image?: TidalImageField;
  imageCover?: TidalImageField;
  albumCount?: number;
  bio?: string;
}

interface TidalPlaylist {
  id?: number | string;
  uuid?: string | number;
  title?: string;
  name?: string;
  cover?: TidalImageField;
  image?: TidalImageField;
  imageCover?: TidalImageField;
  squareImage?: TidalImageField;
  picture?: TidalImageField;
  numberOfTracks?: number;
  creator?: { id?: number | string; name?: string };
  description?: string;
  items?: TidalTrack[];
}


const resolveCover = (
  item: {
    cover?: TidalImageField;
    image?: TidalImageField;
    imageCover?: TidalImageField;
    album?: TidalAlbumRef;
  },
  size = 640,
): string | undefined => {
  return (
    tidalCoverUrl(item.cover, size) ||
    tidalCoverUrl(item.image, size) ||
    tidalCoverUrl(item.imageCover, size) ||
    (item.album && resolveTidalCover(item.album, size)) ||
    undefined
  );
};

const extractArtistName = (item: {
  artist?: TidalArtistRef | string;
  artists?: TidalArtistRef[];
  album?: TidalAlbumRef;
}): string => {
  if (typeof item.artist === "string") return item.artist;
  if (item.artist?.name) return item.artist.name;
  if (item.artists?.length && item.artists[0]?.name) return item.artists[0].name;
  if (typeof item.album?.artist === "string") return item.album.artist;
  if (item.album?.artist?.name) return item.album.artist.name;
  return "Unknown Artist";
};

const buildArtists = (track: TidalTrack): Artist[] => {
  if (typeof track.artist === "string") return [{ name: track.artist }];
  const list: TidalArtistRef[] = track.artists?.length
    ? track.artists
    : track.artist
      ? [track.artist]
      : [];
  return list
    .filter((artist) => artist?.name)
    .map((artist) => ({
      id: artist.id != null ? String(artist.id) : undefined,
      name: artist.name as string,
    }));
};


const TIDAL_TAG_PRIORITY: ReadonlyArray<string> = [
  "HIRES_LOSSLESS",
  "HI_RES_LOSSLESS",
  "HI_RES",
  "LOSSLESS",
  "HIGH",
  "LOW",
];

const pickFromTag = (tag: string): AudioQuality | undefined => {
  switch (tag) {
    case "HIRES_LOSSLESS":
    case "HI_RES_LOSSLESS":
    case "HI_RES":
      return { codec: "flac", sampleRate: 0, bitsPerSample: 24, bitRate: 0, channels: 2 };
    case "LOSSLESS":
      return { codec: "flac", sampleRate: 0, bitsPerSample: 16, bitRate: 0, channels: 2 };
    case "HIGH":
      return { codec: "aac", sampleRate: 0, bitsPerSample: 16, bitRate: 320000, channels: 2 };
    case "LOW":
      return { codec: "aac", sampleRate: 0, bitsPerSample: 16, bitRate: 96000, channels: 2 };
    default:
      return undefined;
  }
};

const pickQualityFromTags = (track: TidalTrack): AudioQuality | undefined => {
  const tags = track.mediaMetadata?.tags;
  if (!Array.isArray(tags) || tags.length === 0) return undefined;
  for (const tag of TIDAL_TAG_PRIORITY) {
    if (tags.includes(tag)) return pickFromTag(tag);
  }
  return undefined;
};

const pickQuality = (track: TidalTrack): AudioQuality | undefined => {
  const byTag = pickQualityFromTags(track);
  if (byTag) return byTag;
  return pickFromTag((track.audioQuality || "").toUpperCase());
};

const albumArtistName = (album: {
  artist?: TidalArtistRef | string;
  artists?: TidalArtistRef[];
}): string | undefined =>
  (typeof album.artist === "string" ? album.artist : album.artist?.name) ??
  album.artists?.[0]?.name;

export const songToTrack = (track: TidalTrack): Track => {
  const artistName = extractArtistName(track);
  const title = track.version ? `${track.title ?? ""} (${track.version})` : (track.title ?? "");
  return {
    id: String(track.id),
    source: "tidal",
    title,
    artists: artistName !== "Unknown Artist" ? buildArtists(track) : [],
    album: track.album
      ? {
          id: String(track.album.id ?? ""),
          name: track.album.title ?? "",
          cover: resolveCover(track.album, coverSizePair("tidal").small),
          artist: albumArtistName(track.album),
        }
      : undefined,
    duration: (track.duration ?? 0) * 1000,
    cover: resolveCover(track, coverSizePair("tidal").small),
    coverOriginal: resolveCover(track, coverSizePair("tidal").large),
    track: track.trackNumber,
    disc: track.volumeNumber ?? track.discNumber,
    quality: pickQuality(track),
  };
};

export const songsToTracks = (tracks: TidalTrack[] | undefined | null): Track[] =>
  tracks?.map(songToTrack) ?? [];

export const tidalTrackToTrack = songToTrack;

export const toAlbum = (raw: TidalAlbum): Album => ({
  id: String(raw.id),
  name: raw.title ?? "",
  cover: resolveTidalCover(raw, coverSizePair("tidal").small),
  artist: albumArtistName(raw),
  trackCount: raw.numberOfTracks,
  year: raw.releaseDate ? new Date(raw.releaseDate).getFullYear() : undefined,
});

export const albumToCover = (album: TidalAlbum): CoverItem => ({
  id: String(album.id),
  title: album.title ?? "",
  cover: resolveTidalCover(album, coverSizePair("tidal").small),
  subtitle: albumArtistName(album) ?? "",
  trackCount: album.numberOfTracks ?? 0,
});

export const toArtist = (raw: TidalArtist): Artist => ({
  id: String(raw.id),
  name: raw.name ?? "",
  avatar:
    tidalCoverUrl(raw.picture, coverSizePair("tidal").small) ||
    resolveTidalCover(raw, coverSizePair("tidal").small),
  albumCount: raw.albumCount,
});

export const artistToCover = (artist: TidalArtist): CoverItem => ({
  id: String(artist.id),
  title: artist.name ?? "",
  cover:
    tidalCoverUrl(artist.picture, coverSizePair("tidal").small) ||
    resolveTidalCover(artist, coverSizePair("tidal").small),
  subtitle: "",
  trackCount: artist.albumCount ?? 0,
});

export const toPlaylist = (raw: TidalPlaylist): Playlist => ({
  id: String(raw.uuid ?? raw.id),
  name: raw.title ?? raw.name ?? "",
  cover: resolveTidalCover(raw, coverSizePair("tidal").small),
  description: raw.description,
  trackCount: raw.numberOfTracks,
  owner: raw.creator?.name,
});

export const playlistToCover = (playlist: TidalPlaylist): CoverItem => ({
  id: String(playlist.uuid ?? playlist.id),
  title: playlist.title ?? playlist.name ?? "",
  cover: resolveTidalCover(playlist, coverSizePair("tidal").small),
  subtitle: playlist.creator?.name ?? "",
  trackCount: playlist.numberOfTracks ?? 0,
});

export type { TidalTrack, TidalAlbum, TidalArtist, TidalPlaylist, TidalArtistRef, TidalAlbumRef };
