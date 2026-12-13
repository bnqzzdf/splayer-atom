import type {
  AddPlaylistWorkRequest,
  LegacyPlaylistRecord,
  PlaylistApi,
  PlaylistDetail,
  PlaylistSummary,
  PlaylistUpdateInput,
  ReorderPlaylistRequest,
} from "@shared/types/playlist";
import { controlAssetUrl, mapTrack, serverAssetUrl } from "./controlAssets";
import { request } from "./controlClient";

const mapSummary = (playlist: PlaylistSummary): PlaylistSummary => ({
  ...playlist,
  cover: controlAssetUrl(playlist.cover),
});

const mapDetail = (playlist: PlaylistDetail | null): PlaylistDetail | null =>
  playlist
    ? {
        ...mapSummary(playlist),
        tracks: playlist.tracks.map(mapTrack),
        workGroups: playlist.workGroups,
      }
    : null;

const unwrapPlaylistDetail = (
  payload: PlaylistDetail | { data?: PlaylistDetail | null } | null,
): PlaylistDetail | null => {
  if (!payload) return null;
  if ("tracks" in payload) return mapDetail(payload);
  return mapDetail(payload.data ?? null);
};

export const addPlaylistWorkDetail = async (
  id: string,
  input: AddPlaylistWorkRequest,
): Promise<PlaylistDetail | null> => {
  const payload = await request<PlaylistDetail | { data?: PlaylistDetail | null } | null>(
    `/playlists/${encodeURIComponent(id)}/works`,
    {
      method: "POST",
      body: JSON.stringify(input),
    },
  );
  return unwrapPlaylistDetail(payload);
};

export const reorderPlaylistDetail = async (
  id: string,
  input: ReorderPlaylistRequest,
): Promise<PlaylistDetail | null> => {
  const payload = await request<PlaylistDetail | { data?: PlaylistDetail | null } | null>(
    `/playlists/${encodeURIComponent(id)}/reorder`,
    {
      method: "POST",
      body: JSON.stringify(input),
    },
  );
  return unwrapPlaylistDetail(payload);
};

const toServerUpdate = (input: PlaylistUpdateInput): PlaylistUpdateInput => ({
  ...input,
  cover: serverAssetUrl(input.cover),
});

const toServerLegacy = (record: LegacyPlaylistRecord): LegacyPlaylistRecord => ({
  ...record,
  cover: serverAssetUrl(record.cover),
});

export const playlistClient: PlaylistApi = {
  list: async () => (await request<PlaylistSummary[]>("/playlists")).map(mapSummary),
  get: async (id) =>
    mapDetail(await request<PlaylistDetail | null>(`/playlists/${encodeURIComponent(id)}`)),
  create: async (input) =>
    mapSummary(
      await request<PlaylistSummary>("/playlists", {
        method: "POST",
        body: JSON.stringify(input),
      }),
    ),
  update: async (id, input) => {
    const playlist = await request<PlaylistSummary | null>(`/playlists/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify(toServerUpdate(input)),
    });
    return playlist ? mapSummary(playlist) : null;
  },
  remove: async (id) => {
    await request(`/playlists/${encodeURIComponent(id)}`, { method: "DELETE" });
  },
  addTracks: async (id, trackIds) =>
    (
      await request<{ count: number }>(`/playlists/${encodeURIComponent(id)}/tracks`, {
        method: "POST",
        body: JSON.stringify({ trackIds }),
      })
    ).count,
  addWork: async (id, input) => (await addPlaylistWorkDetail(id, input))?.trackCount ?? 0,
  reorder: reorderPlaylistDetail,
  removeTracks: async (id, trackIds) =>
    (
      await request<{ count: number }>(`/playlists/${encodeURIComponent(id)}/tracks`, {
        method: "DELETE",
        body: JSON.stringify({ trackIds }),
      })
    ).count,
  importLegacy: async (records) => {
    await request("/playlists/import-legacy", {
      method: "POST",
      body: JSON.stringify(records.map(toServerLegacy)),
    });
  },
  clear: async () => {
    await request("/playlists", { method: "DELETE" });
  },
};
