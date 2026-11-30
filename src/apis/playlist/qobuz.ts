
import type { Playlist, Track } from "@shared/types/player";
import { qobuzCall } from "@/apis/qobuz";
import {
  songsToTracks,
  toPlaylist,
  type QobuzImage,
  type QobuzPlaylist,
  type QobuzTrack,
} from "@/utils/format/qobuz";

export const fetchPlaylist = async (
  playlistId: string,
): Promise<{ playlist: Playlist; tracks: Track[] } | null> => {
  const data = await qobuzCall<QobuzPlaylist>("playlist_get", {
    playlist_id: playlistId,
  });
  if (!data?.id) return null;
  const rawTracks = (data?.tracks?.items ?? []) as QobuzTrack[];
  const playlistCover: QobuzImage | undefined = data.image;
  const enrichedTracks: QobuzTrack[] = rawTracks.map((t) => {
    if (t.album?.image?.large) return t;
    return {
      ...t,
      album: {
        id: t.album?.id ?? data.id,
        title: t.album?.title ?? data.name ?? data.title,
        image: playlistCover ?? t.album?.image,
        artist: t.album?.artist,
      },
    };
  });
  return {
    playlist: toPlaylist(data),
    tracks: songsToTracks(enrichedTracks),
  };
};
