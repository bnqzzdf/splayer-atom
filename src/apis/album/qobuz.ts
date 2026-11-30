
import type { Album, Track } from "@shared/types/player";
import { qobuzCall } from "@/apis/qobuz";
import {
  songsToTracks,
  toAlbum,
  type QobuzAlbum,
  type QobuzTrack,
  type QobuzImage,
} from "@/utils/format/qobuz";

type QobuzAlbumResponse = QobuzAlbum;

export const fetchAlbum = async (
  albumId: string,
): Promise<{ album: Album; tracks: Track[]; description?: string } | null> => {
  const data = await qobuzCall<QobuzAlbumResponse>("album_get", { album_id: albumId });
  if (!data?.id) return null;

  const rawTracks = (data?.tracks?.items ?? []) as QobuzTrack[];
  const albumImage: QobuzImage | undefined = data.image;
  const enrichedTracks: QobuzTrack[] = rawTracks.map((t) => ({
    ...t,
    album: {
      id: data.id,
      title: data.title,
      image: albumImage,
      artist: data.artist,
    },
  }));
  return {
    album: toAlbum(data),
    tracks: songsToTracks(enrichedTracks),
    description: data.description,
  };
};
