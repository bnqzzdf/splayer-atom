import type { CollectionType } from "@/types/collection";
import { fetchAlbum as fetchQobuzAlbum } from "@/apis/album/qobuz";
import { fetchPlaylist as fetchQobuzPlaylist } from "@/apis/playlist/qobuz";
import { fetchAlbum as fetchTidalAlbum } from "@/apis/album/tidal";
import { fetchPlaylist as fetchTidalPlaylist } from "@/apis/playlist/tidal";
import type { LoadCollectionOptions } from "./types";

const providers = {
  qobuz: { fetchAlbum: fetchQobuzAlbum, fetchPlaylist: fetchQobuzPlaylist },
  tidal: { fetchAlbum: fetchTidalAlbum, fetchPlaylist: fetchTidalPlaylist },
};

export const loadOnlineCollection = async (
  source: keyof typeof providers,
  type: CollectionType,
  id: string,
  options: LoadCollectionOptions,
): Promise<void> => {
  const { fetchAlbum, fetchPlaylist } = providers[source];
  const originalId = decodeURIComponent(id);
  const fallbackName = options.fallbackName ?? originalId;

  if (type === "album") {
    const result = await fetchAlbum(originalId);
    if (options.signal?.aborted) return;
    if (!result) {
      options.onUpdate(null);
      return;
    }
    options.onUpdate({
      id: result.album.id ?? originalId,
      type,
      source,
      title: result.album.name || fallbackName,
      cover: result.album.cover,
      creator: result.album.artist,
      tracks: result.tracks,
      trackCount: result.album.trackCount ?? result.tracks.length,
      description: result.description,
    });
    return;
  }

  if (type === "playlist") {
    const result = await fetchPlaylist(originalId);
    if (options.signal?.aborted) return;
    if (!result) {
      options.onUpdate(null);
      return;
    }
    options.onUpdate({
      id: result.playlist.id ?? originalId,
      type,
      source,
      title: result.playlist.name || fallbackName,
      cover: result.playlist.cover,
      description: result.playlist.description,
      creator: result.playlist.owner,
      tracks: result.tracks,
      trackCount: result.playlist.trackCount ?? result.tracks.length,
    });
    return;
  }

  options.onUpdate(null);
};
