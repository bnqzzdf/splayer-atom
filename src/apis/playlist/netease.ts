import type { Playlist, Track } from "@shared/types/player";
import type { CoverItem } from "@/types/artist";
import { netease as neteaseApi } from "@/apis/netease";
import { ensureOk, songsToTracks, toAlbum, toArtist, toPlaylist } from "@/utils/format/netease";
import { albumToCoverItem, artistToCoverItem } from "@/utils/format/coverItem";
import { songsByIds } from "@/apis/song/netease";

const SONG_DETAIL_BATCH = 500;

export interface FetchPlaylistOptions {
  onMeta?: (meta: Playlist) => void;
  onBatch?: (batch: Track[]) => void;
  signal?: AbortSignal;
}

export const fetchPlaylist = async (
  playlistId: string,
  options: FetchPlaylistOptions = {},
): Promise<void> => {
  if (options.signal?.aborted) return;
  const body = await neteaseApi.playlist_detail({ id: playlistId });
  if (options.signal?.aborted) return;
  const raw = body?.playlist;
  if (!raw) return;

  options.onMeta?.(toPlaylist(raw));

  const firstBatch = songsToTracks(raw.tracks);
  if (firstBatch.length > 0) options.onBatch?.(firstBatch);

  const have = new Set(firstBatch.map((t) => Number(t.id)));
  const missing: number[] = (raw.trackIds ?? [])
    .map((item: { id: number }) => item.id)
    .filter((tid: number) => !have.has(tid));

  for (let i = 0; i < missing.length; i += SONG_DETAIL_BATCH) {
    if (options.signal?.aborted) return;
    const chunk = missing.slice(i, i + SONG_DETAIL_BATCH);
    const batch = await songsByIds(chunk);
    if (options.signal?.aborted) return;
    if (batch.length > 0) options.onBatch?.(batch);
  }
};

export const createPlaylist = async (name: string, privacy: 0 | 10 = 0): Promise<Playlist> => {
  const body = ensureOk(await neteaseApi.playlist_create({ name, privacy }));
  return toPlaylist(body.playlist);
};

export const deletePlaylist = async (id: string): Promise<void> => {
  ensureOk(await neteaseApi.playlist_delete({ id }));
};

export const updatePlaylistName = async (id: string, name: string): Promise<void> => {
  ensureOk(await neteaseApi.playlist_name_update({ id, name }));
};

export const updatePlaylistDesc = async (id: string, desc: string): Promise<void> => {
  ensureOk(await neteaseApi.playlist_desc_update({ id, desc }));
};

export const addToPlaylist = async (playlistId: string, trackIds: string[]): Promise<number> => {
  if (trackIds.length === 0) return 0;
  const body = ensureOk(
    await neteaseApi.playlist_tracks({
      op: "add",
      pid: playlistId,
      tracks: trackIds.join(","),
    }),
  );
  return typeof body.count === "number" ? body.count : trackIds.length;
};

export const removeFromPlaylist = async (playlistId: string, trackIds: string[]): Promise<void> => {
  if (trackIds.length === 0) return;
  ensureOk(
    await neteaseApi.playlist_tracks({
      op: "del",
      pid: playlistId,
      tracks: trackIds.join(","),
    }),
  );
};

export const subscribePlaylist = async (id: string, subscribe: boolean): Promise<void> => {
  ensureOk(await neteaseApi.playlist_subscribe({ id, t: subscribe ? 1 : 2 }));
};

interface NcmAlbumsResponse {
  code?: number;
  albums?: unknown[];
}

interface NcmArtistsResponse {
  code?: number;
  artists?: unknown[];
}

export const fetchNeteaseNewAlbums = async (
  limit = 30,
  area = "ALL",
  offset = 0,
): Promise<CoverItem[]> => {
  const body = await neteaseApi.album_new<NcmAlbumsResponse>({ area, offset, limit });
  return (body?.albums ?? []).map((raw) => albumToCoverItem(toAlbum(raw)));
};

export const fetchNeteaseHotArtists = async (
  limit = 30,
  area = -1,
  offset = 0,
): Promise<CoverItem[]> => {
  const body = await neteaseApi.artist_list<NcmArtistsResponse>({ area, offset, limit });
  return (body?.artists ?? []).map((raw) => artistToCoverItem(toArtist(raw)));
};

export interface NcmToplistEntry {
  id: string;
  name: string;
  cover?: string;
  updateFrequency?: string;
  trackCount?: number;
  toplistType?: string;
}

export interface NcmToplist {
  special: NcmToplistEntry[];
  global: NcmToplistEntry[];
}

export const fetchNeteaseToplist = async (): Promise<NcmToplist> => {
  const body = await neteaseApi.toplist<{ list?: NcmToplistEntry[] }>({});
  const list = body?.list ?? [];
  return {
    special: list.filter((item) => Boolean(item.toplistType)),
    global: list.filter((item) => !item.toplistType),
  };
};
