import type { Album, Artist, Playlist } from "@shared/types/player";
import {
  neteaseSongToTrack,
  neteaseSongsToTracks,
  withNeteasePicSize,
} from "@shared/utils/neteaseTrack";
import type { UserSubcount } from "@/types/user";
import type { NeteaseSong } from "@/types/netease";

interface NeteaseError {
  code?: number;
  message?: string;
  msg?: string;
}

export const ensureOk = <T>(body: T): T => {
  const meta = body as NeteaseError | null | undefined;
  if (!meta || meta.code !== 200) {
    throw new Error(meta?.message ?? meta?.msg ?? "");
  }
  return body;
};

export const withPicSize = withNeteasePicSize;
export const songToTrack = (song: NeteaseSong) => neteaseSongToTrack(song);
export const songsToTracks = (songs: NeteaseSong[] | undefined | null) =>
  neteaseSongsToTracks(songs);

export const toPlaylist = (raw: any): Playlist => ({
  id: String(raw.id),
  name: raw.name,
  cover: withPicSize(raw.coverImgUrl),
  description: raw.description,
  trackCount: raw.trackCount,
  owner: raw.creator?.nickname,
});

export const toAlbum = (raw: any): Album => ({
  id: String(raw.id),
  name: raw.name,
  cover: withPicSize(raw.picUrl),
  artist: raw.artists?.map((a: { name: string }) => a.name).join(" / ") ?? raw.artist?.name,
  trackCount: raw.size,
  year: raw.publishTime ? new Date(raw.publishTime).getFullYear() : undefined,
});

export const toArtist = (raw: any): Artist => ({
  id: String(raw.id),
  name: raw.name,
  avatar: withPicSize(raw.img1v1Url ?? raw.picUrl),
  albumCount: raw.albumSize,
});

export const toSubcount = (raw: any): UserSubcount => ({
  createdPlaylistCount: raw.createdPlaylistCount ?? 0,
  subPlaylistCount: raw.subPlaylistCount ?? 0,
  artistCount: raw.artistCount ?? 0,
});
