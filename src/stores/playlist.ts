import localforage from "localforage";
import type { Track } from "@shared/types/player";
import type { LegacyPlaylistRecord, PlaylistDetail, PlaylistSummary } from "@shared/types/playlist";
import type { Collection } from "@/types/collection";
import {
  addPlaylistWorkDetail,
  playlistClient,
  reorderPlaylistDetail,
} from "@/core/playlistClient";

const legacyDb = localforage.createInstance({ name: "splayer", storeName: "playlists" });

export const usePlaylistStore = defineStore("playlist", () => {
  const playlists = shallowRef<PlaylistSummary[]>([]);
  const initialized = ref(false);
  let loadPromise: Promise<void> | null = null;

  const migrateLegacy = async (): Promise<void> => {
    const records: LegacyPlaylistRecord[] = [];
    await legacyDb.iterate<LegacyPlaylistRecord, void>((record) => {
      records.push({
        id: record.id,
        title: record.title,
        description: record.description,
        cover: record.cover,
        trackIds: record.trackIds,
        createTime: record.createTime,
        updateTime: record.updateTime,
      });
    });
    if (records.length === 0) return;
    await playlistClient.importLegacy(records);
    await legacyDb.clear();
  };

  const load = async (): Promise<void> => {
    if (loadPromise) return loadPromise;
    loadPromise = (async () => {
      try {
        await migrateLegacy();
        playlists.value = await playlistClient.list();
        initialized.value = true;
      } finally {
        loadPromise = null;
      }
    })();
    return loadPromise;
  };

  const syncPlaylistSummary = (detail: PlaylistDetail): void => {
    const summary: PlaylistSummary = {
      id: detail.id,
      type: detail.type,
      title: detail.title,
      description: detail.description,
      cover: detail.cover,
      trackCount: detail.tracks.length,
      createTime: detail.createTime,
      updateTime: detail.updateTime,
    };
    const exists = playlists.value.some((playlist) => playlist.id === detail.id);
    playlists.value = exists
      ? playlists.value.map((playlist) => (playlist.id === detail.id ? summary : playlist))
      : [summary, ...playlists.value];
  };

  const getDetail = async (id: string): Promise<PlaylistDetail | null> => {
    const detail = await playlistClient.get(id);
    if (!detail || detail.type !== "local") return null;
    return detail;
  };

  const get = async (id: string): Promise<Collection | null> => {
    const detail = await getDetail(id);
    if (!detail) return null;
    return {
      id: detail.id,
      type: "playlist",
      source: "local",
      title: detail.title,
      description: detail.description,
      cover: detail.cover,
      tracks: detail.tracks,
      trackCount: detail.tracks.length,
      createTime: detail.createTime,
      updateTime: detail.updateTime,
    };
  };

  const create = async (title: string, description?: string): Promise<Collection> => {
    const created = await playlistClient.create({
      type: "local",
      title,
      description,
    });
    playlists.value = [created, ...playlists.value];
    return {
      id: created.id,
      type: "playlist",
      source: "local",
      title: created.title,
      description: created.description,
      cover: created.cover,
      tracks: [],
      trackCount: 0,
      createTime: created.createTime,
      updateTime: created.updateTime,
    };
  };

  const update = async (
    id: string,
    data: Partial<Pick<PlaylistSummary, "title" | "description">>,
  ): Promise<void> => {
    const updated = await playlistClient.update(id, data);
    if (!updated) return;
    playlists.value = playlists.value.map((playlist) => (playlist.id === id ? updated : playlist));
  };

  const remove = async (id: string): Promise<void> => {
    await playlistClient.remove(id);
    playlists.value = playlists.value.filter((playlist) => playlist.id !== id);
  };

  const addTracks = async (id: string, tracks: Track[]): Promise<number> => {
    const count = await playlistClient.addTracks(
      id,
      tracks.map((track) => track.id),
    );
    if (count > 0) {
      const cover = tracks.find((track) => track.cover)?.cover;
      playlists.value = playlists.value.map((playlist) =>
        playlist.id === id
          ? {
              ...playlist,
              cover: cover ?? playlist.cover,
              trackCount: playlist.trackCount + count,
              updateTime: Date.now(),
            }
          : playlist,
      );
    }
    return count;
  };

  const removeTracks = async (id: string, trackIds: string[]): Promise<void> => {
    const count = await playlistClient.removeTracks(id, trackIds);
    if (count === 0) return;
    playlists.value = playlists.value.map((playlist) => {
      if (playlist.id !== id) return playlist;
      const trackCount = Math.max(0, playlist.trackCount - count);
      return {
        ...playlist,
        cover: trackCount === 0 ? undefined : playlist.cover,
        trackCount,
        updateTime: Date.now(),
      };
    });
  };

  const addWorkToPlaylist = async (
    playlistId: string,
    trackIds: string[],
    options?: { groupId?: string; position?: "append" | "prepend" },
  ): Promise<PlaylistDetail | null> => {
    if (trackIds.length === 0) return null;
    const detail = await addPlaylistWorkDetail(playlistId, {
      trackIds,
      groupId: options?.groupId,
      position: options?.position ?? "append",
    });
    if (detail) syncPlaylistSummary(detail);
    return detail;
  };

  const reorderPlaylist = async (
    playlistId: string,
    fromIndex: number,
    toIndex: number,
    count = 1,
  ): Promise<PlaylistDetail | null> => {
    const detail = await reorderPlaylistDetail(playlistId, { fromIndex, toIndex, count });
    if (detail) syncPlaylistSummary(detail);
    return detail;
  };

  const clear = async (): Promise<void> => {
    await playlistClient.clear();
    await legacyDb.clear();
    playlists.value = [];
  };

  return {
    playlists,
    localPlaylists: playlists,
    initialized,
    load,
    get,
    getDetail,
    create,
    update,
    remove,
    addTracks,
    addWorkToPlaylist,
    reorderPlaylist,
    removeTracks,
    clear,
  };
});
