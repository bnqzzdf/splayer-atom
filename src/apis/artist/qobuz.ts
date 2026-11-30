
import type { Album, Artist, Track } from "@shared/types/player";
import type { CoverItem } from "@/types/artist";
import { qobuzCall } from "@/apis/qobuz";
import {
  songsToTracks,
  toAlbum,
  toArtist,
  playlistToCover,
  type QobuzAlbum,
  type QobuzArtist,
  type QobuzImage,
  type QobuzPlaylist,
  type QobuzTrack,
} from "@/utils/format/qobuz";

interface QobuzArtistResponse extends QobuzArtist {
  albums?: { items?: QobuzAlbum[]; total?: number };
  playlists?: QobuzPlaylist[];
}

interface QobuzSearchResponse {
  tracks?: { items?: QobuzTrack[]; total?: number };
}

const enrichTracksWithAlbumCover = (tracks: QobuzTrack[], albums: QobuzAlbum[]): QobuzTrack[] => {
  const albumMap = new Map<string, QobuzAlbum>();
  for (const a of albums) {
    if (a?.id != null) albumMap.set(String(a.id), a);
  }
  const artistAlbumFallback = new Map<string, QobuzAlbum>();
  for (const a of albums) {
    if (!a.image) continue;
    const name = a.artist?.name?.trim().toLowerCase();
    if (name && !artistAlbumFallback.has(name)) artistAlbumFallback.set(name, a);
  }
  return tracks.map((t) => {
    const albumId = t.album?.id;
    if (albumId != null) {
      const matched = albumMap.get(String(albumId));
      if (t.album?.image?.large || t.album?.image?.small) return t;
      if (!matched?.image) return t;
      const image: QobuzImage = matched.image;
      return {
        ...t,
        album: {
          ...t.album,
          id: matched.id,
          title: matched.title,
          image,
          artist: matched.artist,
        },
      };
    }
    const performerName = t.performer?.name?.trim().toLowerCase();
    if (performerName) {
      const fallback = artistAlbumFallback.get(performerName);
      if (fallback?.image) {
        const image: QobuzImage = fallback.image;
        return {
          ...t,
          album: {
            id: fallback.id,
            title: fallback.title,
            image,
            artist: fallback.artist,
          },
        };
      }
    }
    return t;
  });
};

export const fetchArtist = async (
  artistId: string,
): Promise<{ artist: Artist; tracks: Track[]; albums: Album[]; playlists: CoverItem[] } | null> => {
  const profile = await qobuzCall<QobuzArtistResponse>("artist_get", {
    artist_id: artistId,
    extra: "albums,playlists",
    limit: 100,
  });
  if (!profile?.id) return null;

  const artist = toArtist(profile);
  const albums = (profile.albums?.items ?? []).map(toAlbum);
  const playlists = (profile.playlists ?? []).map(playlistToCover);

  let tracks: Track[] = [];
  if (artist.name) {
    try {
      const searchResp = await qobuzCall<QobuzSearchResponse>("catalog_search", {
        query: artist.name,
        type: "tracks",
        limit: 30,
      });
      const rawTracks = searchResp?.tracks?.items ?? [];
      tracks = songsToTracks(enrichTracksWithAlbumCover(rawTracks, profile.albums?.items ?? []));
    } catch {
    }
  }

  return { artist, tracks, albums, playlists };
};
