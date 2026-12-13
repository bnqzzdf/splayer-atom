import type {
  AlbumClassicalDetail,
  AlbumSummary,
  ArtistSummary,
  ClassicalPersonRole,
  ComposerDetail,
  ComposerSummary,
  LibraryApi,
  LibraryFacets,
  LibraryFilterParams,
  LocalMetadataStatus,
  LocalQuickSearchResult,
  PerformerDetail,
  PerformerSummary,
  ScanProgress,
  WorkDetail,
  WorkRecordingItem,
  WorkSummary,
} from "@shared/types/library";
import type { IpcResponse, Track } from "@shared/types/player";
import type { TagEditRequest, TagWriteOutcome, TrackTags } from "@shared/types/tagEditor";
import { request } from "@/core/controlClient";
import { controlAssetUrl, mapTrack } from "@/core/controlAssets";

const errorText = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const asIpc = async <T>(loader: () => Promise<T>): Promise<IpcResponse<T>> => {
  try {
    return { success: true, data: await loader() };
  } catch (error) {
    return { success: false, error: errorText(error) };
  }
};

const json = (body: unknown): RequestInit => ({
  method: "POST",
  body: JSON.stringify(body),
});

const mapAlbum = (album: AlbumSummary): AlbumSummary => ({
  ...album,
  cover: controlAssetUrl(album.cover),
});

const mapArtist = (artist: ArtistSummary): ArtistSummary => ({
  ...artist,
  cover: controlAssetUrl(artist.cover),
});

const mapComposer = (composer: ComposerSummary): ComposerSummary => ({
  ...composer,
  cover: controlAssetUrl(composer.cover),
});

const mapPerformer = (performer: PerformerSummary): PerformerSummary => ({
  ...performer,
  cover: controlAssetUrl(performer.cover),
});

const mapWork = (work: WorkSummary): WorkSummary => ({
  ...work,
  cover: controlAssetUrl(work.cover),
});

const mapWorkRecording = (recording: WorkRecordingItem): WorkRecordingItem => ({
  ...recording,
  cover: controlAssetUrl(recording.cover),
  tracks: recording.tracks.map(mapTrack),
});

const buildQueryString = (params?: Record<string, string | undefined>): string => {
  if (!params) return "";
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    const trimmed = value?.trim();
    if (trimmed) search.set(key, trimmed);
  }
  const text = search.toString();
  return text ? `?${text}` : "";
};

const filterQuery = (params?: LibraryFilterParams): string =>
  buildQueryString(params as Record<string, string | undefined> | undefined);

export const libraryClient: LibraryApi = {
  scan: (incremental = true) =>
    request<IpcResponse>("/library/scan", json({ incremental })).catch((error) => ({
      success: false,
      error: errorText(error),
    })),

  cancelScan: () =>
    request<IpcResponse>("/library/scan/cancel", { method: "POST" }).catch((error) => ({
      success: false,
      error: errorText(error),
    })),

  getTracks: (params) =>
    asIpc(async () =>
      (await request<{ data: Track[] }>(`/library/tracks${filterQuery(params)}`)).data.map(
        mapTrack,
      ),
    ),

  getAlbums: (params) =>
    asIpc(async () =>
      (await request<{ data: AlbumSummary[] }>(`/library/albums${filterQuery(params)}`)).data.map(
        mapAlbum,
      ),
    ),

  getArtists: () =>
    asIpc(async () =>
      (await request<{ data: ArtistSummary[] }>("/library/artists")).data.map(mapArtist),
    ),

  getComposers: (params) =>
    asIpc(async () =>
      (
        await request<{ data: ComposerSummary[] }>(
          `/library/composers${buildQueryString(params as Record<string, string | undefined> | undefined)}`,
        )
      ).data.map(mapComposer),
    ),

  getComposerDetail: (id) =>
    asIpc(async () => {
      const data = (
        await request<{ data: ComposerDetail }>(`/library/composers/${encodeURIComponent(id)}`)
      ).data;
      return {
        composer: mapComposer(data.composer),
        works: data.works.map(mapWork),
        albums: data.albums.map(mapAlbum),
        topPerformers: data.topPerformers.map(mapPerformer),
      };
    }),

  getWorks: (params) =>
    asIpc(async () =>
      (await request<{ data: WorkSummary[] }>(`/library/works${filterQuery(params)}`)).data.map(
        mapWork,
      ),
    ),

  getWorkDetail: (id) =>
    asIpc(async () => {
      const data = (await request<{ data: WorkDetail }>(`/library/works/${encodeURIComponent(id)}`))
        .data;
      return {
        work: mapWork(data.work),
        recordings: data.recordings.map(mapWorkRecording),
      };
    }),

  getPerformers: (params?: {
    role?: ClassicalPersonRole;
    q?: string;
    sort?: string;
    order?: "asc" | "desc";
  }) =>
    asIpc(async () =>
      (
        await request<{ data: PerformerSummary[] }>(
          `/library/performers${buildQueryString(params as Record<string, string | undefined> | undefined)}`,
        )
      ).data.map(mapPerformer),
    ),

  getPerformerDetail: (id) =>
    asIpc(async () => {
      const data = (
        await request<{ data: PerformerDetail }>(`/library/performers/${encodeURIComponent(id)}`)
      ).data;
      return {
        performer: mapPerformer(data.performer),
        works: data.works.map(mapWork),
        albums: data.albums.map(mapAlbum),
      };
    }),

  getFacets: (params) =>
    asIpc(async () => (await request<{ data: LibraryFacets }>(`/library/facets${filterQuery(params)}`)).data),

  getAlbumTracks: (albumId, albumName) =>
    asIpc(async () =>
      (
        await request<{ data: Track[] }>(
          `/library/albums/${encodeURIComponent(albumId)}/tracks${
            albumName ? `?name=${encodeURIComponent(albumName)}` : ""
          }`,
        )
      ).data.map(mapTrack),
    ),

  getAlbumClassical: (albumId, albumName) =>
    asIpc(async () =>
      (
        await request<{ data: AlbumClassicalDetail }>(
          `/library/albums/${encodeURIComponent(albumId)}/classical${
            albumName ? `?name=${encodeURIComponent(albumName)}` : ""
          }`,
        )
      ).data,
    ),

  getMetadataStatus: () =>
    asIpc(
      async () => (await request<{ data: LocalMetadataStatus }>("/library/metadata-status")).data,
    ),

  quickSearch: (query, limit) =>
    asIpc(async () => {
      const params = new URLSearchParams({ q: query });
      if (limit != null && limit > 0) params.set("limit", String(limit));
      const data = (await request<{ data: LocalQuickSearchResult }>(`/library/quick-search?${params}`))
        .data;
      return {
        ...data,
        albums: data.albums.map(mapAlbum),
        tracks: data.tracks.map(mapTrack),
      };
    }),

  getArtistTracks: (artistName) =>
    asIpc(async () =>
      (
        await request<{ data: Track[] }>(
          `/library/artists/${encodeURIComponent(artistName)}/tracks`,
        )
      ).data.map(mapTrack),
    ),

  getTracksByIds: (ids) =>
    asIpc(async () =>
      (
        await request<{ data: Track[] }>(
          `/library/tracks/by-ids?ids=${encodeURIComponent(ids.join(","))}`,
        )
      ).data.map(mapTrack),
    ),

  searchTracks: (query) =>
    asIpc(async () =>
      (
        await request<{ data: Track[] }>(
          `/library/search?type=songs&q=${encodeURIComponent(query)}&limit=500`,
        )
      ).data.map(mapTrack),
    ),

  getTrackCount: () => asIpc(async () => (await request<{ data: number }>("/library/count")).data),

  getRandomTrack: () =>
    asIpc(async () => {
      const track = (await request<{ data: Track | null }>("/library/random-one")).data;
      return track ? mapTrack(track) : null;
    }),

  getRandomTracks: (limit) =>
    asIpc(async () =>
      (await request<{ data: Track[] }>(`/library/random?limit=${limit}`)).data.map(mapTrack),
    ),

  getScanProgress: () =>
    asIpc(async () => (await request<{ data: ScanProgress }>("/library/scan-progress")).data),

  addScanDir: (dir) => {
    if (!dir?.trim()) return Promise.resolve({ success: false, error: "CORE_DIRECTORY_REQUIRED" });
    return request<IpcResponse<string>>("/library/scan-dirs/add", json({ dir })).catch((error) => ({
      success: false,
      error: errorText(error),
    }));
  },

  removeScanDir: (dir) =>
    request<IpcResponse>("/library/scan-dirs", {
      method: "DELETE",
      body: JSON.stringify({ dir }),
    }).catch((error) => ({ success: false, error: errorText(error) })),

  getScanDirs: () =>
    asIpc(async () => (await request<{ data: string[] }>("/library/scan-dirs")).data),

  getLikedTrackIds: () =>
    asIpc(async () => (await request<{ data: string[] }>("/library/liked")).data),

  setTrackLiked: (trackId, liked) =>
    request<IpcResponse<string[]>>("/library/liked", json({ trackId, liked })).catch((error) => ({
      success: false,
      error: errorText(error),
    })),

  importLikedTrackIds: (trackIds) =>
    request<IpcResponse<string[]>>("/library/liked/import", json({ trackIds })).catch((error) => ({
      success: false,
      error: errorText(error),
    })),
  readTags: (path) =>
    request<IpcResponse<TrackTags>>("/library/tags/read", json({ path })).catch((error) => ({
      success: false,
      error: errorText(error),
    })),

  writeTags: (edits: TagEditRequest[]) =>
    request<IpcResponse<TagWriteOutcome[]>>("/library/tags/write", json({ edits })).catch(
      (error) => ({
        success: false,
        error: errorText(error),
      }),
    ),

  fetchArtistAvatar: (artistName) =>
    request<IpcResponse<string | null>>(
      `/library/artists/${encodeURIComponent(artistName)}/avatar`,
    ).then((result) => ({
      ...result,
      data: result.data ? (controlAssetUrl(result.data) ?? result.data) : result.data,
    })),

  prefetchArtistAvatars: (artistNames) =>
    request<IpcResponse<Record<string, string>>>(
      "/library/artists/avatars",
      json({ names: artistNames }),
    ).then((result) => ({
      ...result,
      data: result.data
        ? Object.fromEntries(
            Object.entries(result.data).map(([key, value]) => [
              key,
              controlAssetUrl(value) ?? value,
            ]),
          )
        : result.data,
    })),
};
