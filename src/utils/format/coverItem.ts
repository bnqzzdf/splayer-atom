import type { Album, Artist, Playlist } from "@shared/types/player";
import type { CoverItem } from "@/types/artist";

export const albumToCoverItem = (album: Album): CoverItem => ({
  id: album.id ?? "",
  title: album.name,
  cover: album.cover,
  subtitle: album.artist ?? "",
  trackCount: album.trackCount ?? 0,
});

export const artistToCoverItem = (artist: Artist): CoverItem => ({
  id: artist.id ?? "",
  title: artist.name,
  cover: artist.avatar,
  trackCount: 0,
});

export const playlistToCoverItem = (playlist: Playlist): CoverItem => ({
  id: playlist.id ?? "",
  title: playlist.name,
  cover: playlist.cover,
  trackCount: playlist.trackCount ?? 0,
});

export const albumsToCoverItems = (albums: Album[]): CoverItem[] => albums.map(albumToCoverItem);

export const artistsToCoverItems = (artists: Artist[]): CoverItem[] =>
  artists.map(artistToCoverItem);
