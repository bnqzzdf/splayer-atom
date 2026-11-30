import type { Track } from "@shared/types/player";
import type { ArtistProfile } from "@/types/artist";
import { kugou as kgApi } from "@/apis/kugou";
import {
  kgAlbumToCoverItem,
  kgSongsToTracks,
  type KGAlbumItem,
  type KGArtistItem,
  type KGSong,
} from "@/utils/format/kugou";

interface KGArtistDetailResponse {
  code?: number;
  message?: string;
  artist?: KGArtistItem & { intro?: string; avatar?: string };
  songs?: KGSong[];
  albums?: KGAlbumItem[];
}

export const fetchKugouArtist = async (
  id: string,
  fallbackName: string,
): Promise<ArtistProfile> => {
  const body = await kgApi.artist<KGArtistDetailResponse>({ id });
  if (body.code !== 200) throw new Error(body.message || `KG 歌手请求失败: ${body.code}`);

  const tracks = kgSongsToTracks(body.songs);
  const albums = (body.albums ?? []).map(kgAlbumToCoverItem);
  const artistId = String(body.artist?.id ?? id);

  return {
    id: artistId,
    name: body.artist?.name || fallbackName,
    avatar: body.artist?.avatar || body.artist?.cover,
    source: "kugou",
    tracks,
    albums,
    trackCount: body.artist?.songCount ?? tracks.length,
    albumCount: body.artist?.albumCount ?? albums.length,
  };
};

export const fetchKugouArtistSongs = async (
  id: string,
  offset: number,
  limit = 50,
): Promise<{ tracks: Track[]; more: boolean }> => {
  const page = Math.floor(offset / limit) + 1;
  const body = await kgApi.artist<KGArtistDetailResponse>({
    id,
    page,
    pagesize: limit,
    includeAlbums: false,
  });
  if (body.code !== 200) throw new Error(body.message || `KG 歌手歌曲请求失败: ${body.code}`);
  const tracks = kgSongsToTracks(body.songs);
  const total = body.artist?.songCount;
  return {
    tracks,
    more: total != null ? offset + tracks.length < total : tracks.length >= limit,
  };
};
