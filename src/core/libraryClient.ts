import type {
  AlbumClassicalDetail,
  AlbumSummary,
  ArtistSummary,
  AtomSidecarMetadata,
  BatchMetadataEditRequest,
  BatchMetadataEditResult,
  BoxSetDetail,
  BoxSetDiscItem,
  BoxSetOverrideRequest,
  BoxSetSummary,
  BoxSetWorkEntry,
  ClassicalPersonRole,
  ComposerDetail,
  ComposerSummary,
  LibraryApi,
  LibraryFacets,
  LibraryFavoriteEntityType,
  LibraryFavoriteItem,
  LibraryFilterParams,
  LocalFavoritesSnapshot,
  LocalMetadataStatus,
  LocalQuickSearchResult,
  MetadataAuditIssue,
  MetadataAuditResult,
  MusicBrainzApplyRequest,
  MusicBrainzIdentifyResponse,
  PerformerDetail,
  PerformerSummary,
  ScanProgress,
  SidecarImportResult,
  WorkDetail,
  WorkRecordingItem,
  WorkSummary,
} from "@shared/types/library";
import type { IpcResponse, Track } from "@shared/types/player";
import type { TagEditRequest, TagWriteOutcome, TrackTags } from "@shared/types/tagEditor";
import { ensureCoreProtocolCompatible, refreshCoreInfo, request } from "@/core/controlClient";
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

const mapBoxSet = (boxSet: BoxSetSummary): BoxSetSummary => ({
  ...boxSet,
  cover: controlAssetUrl(boxSet.cover),
});

const mapBoxSetDisc = (disc: BoxSetDiscItem): BoxSetDiscItem => ({
  ...disc,
  cover: controlAssetUrl(disc.cover),
});

const mapBoxSetWork = (entry: BoxSetWorkEntry): BoxSetWorkEntry => ({
  ...entry,
  tracks: entry.tracks ? entry.tracks.map(mapTrack) : undefined,
});

const buildQueryString = (params?: Record<string, string | boolean | undefined>): string => {
  if (!params) return "";
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (typeof value === "boolean") {
      if (value) search.set(key, "true");
      continue;
    }
    const trimmed = value?.trim();
    if (trimmed) search.set(key, trimmed);
  }
  const text = search.toString();
  return text ? `?${text}` : "";
};

const filterQuery = (params?: LibraryFilterParams): string =>
  buildQueryString(params as Record<string, string | boolean | undefined> | undefined);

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

  batchEditMetadata: (payload: BatchMetadataEditRequest) =>
    asIpc(
      async () =>
        (
          await request<{ data: BatchMetadataEditResult }>(
            "/library/metadata/batch-edit",
            json(payload),
          )
        ).data,
    ),

  resetMetadataOverride: (trackId: string) =>
    request<IpcResponse>(`/library/metadata/overrides/${encodeURIComponent(trackId)}`, {
      method: "DELETE",
    }).catch((error) => ({
      success: false,
      error: errorText(error),
    })),

  getMetadataAudit: (issue?: MetadataAuditIssue) =>
    asIpc(async () => {
      const qs = issue ? `?issue=${encodeURIComponent(issue)}` : "";
      const data = (await request<{ data: MetadataAuditResult }>(`/library/audit/missing-metadata${qs}`))
        .data;
      return {
        ...data,
        albums: data.albums.map((album) => ({
          ...album,
          cover: controlAssetUrl(album.cover),
        })),
      };
    }),

  identifyAlbumMusicBrainz: (albumId: string, albumName?: string) =>
    asIpc(async () => {
      const qs = albumName ? `?name=${encodeURIComponent(albumName)}` : "";
      return (
        await request<{ data: MusicBrainzIdentifyResponse }>(
          `/library/albums/${encodeURIComponent(albumId)}/identify/musicbrainz${qs}`,
          { method: "POST" },
        )
      ).data;
    }),

  applyMusicBrainzIdentification: (albumId: string, payload: MusicBrainzApplyRequest) =>
    asIpc(
      async () =>
        (
          await request<{ data: BatchMetadataEditResult }>(
            `/library/albums/${encodeURIComponent(albumId)}/identify/apply`,
            json(payload),
          )
        ).data,
    ),

  getFavorites: () =>
    asIpc(async () => {
      const data = (await request<{ data: LocalFavoritesSnapshot }>("/library/favorites")).data;
      return {
        tracks: (data.tracks ?? []).map(mapTrack),
        works: (data.works ?? []).map(mapWork),
        recordings: (data.recordings ?? []).map(mapWorkRecording),
        composers: (data.composers ?? []).map(mapComposer),
        albums: (data.albums ?? []).map(mapAlbum),
        performers: (data.performers ?? []).map(mapPerformer),
        items: data.items ?? [],
      };
    }),

  setEntityFavorite: (
    entityType: LibraryFavoriteEntityType,
    entityId: string,
    liked: boolean,
  ) =>
    asIpc(async () => {
      const res = await request<{
        data: LibraryFavoriteItem[] | { items: LibraryFavoriteItem[] };
      }>("/library/favorites", json({ entityType, entityId, liked }));
      return Array.isArray(res.data) ? res.data : (res.data?.items ?? []);
    }),

  getBoxSets: (params?: { q?: string; sort?: string; order?: "asc" | "desc" }) =>
    asIpc(async () =>
      (
        await request<{ data: BoxSetSummary[] }>(
          `/library/box-sets${buildQueryString(params as Record<string, string | undefined> | undefined)}`,
        )
      ).data.map(mapBoxSet),
    ),

  getBoxSetDetail: (id: string) =>
    asIpc(async () => {
      const data = (
        await request<{ data: BoxSetDetail }>(`/library/box-sets/${encodeURIComponent(id)}`)
      ).data;
      return {
        boxSet: mapBoxSet(data.boxSet),
        discs: (data.discs ?? []).map(mapBoxSetDisc),
        works: (data.works ?? []).map(mapBoxSetWork),
        materials: data.materials ?? [],
      };
    }),

  setBoxSetOverride: (payload: BoxSetOverrideRequest) =>
    asIpc(async () =>
      (
        await request<{ data: BoxSetSummary[] }>("/library/box-sets/override", json(payload))
      ).data.map(mapBoxSet),
    ),

  exportAlbumSidecar: (albumId: string, albumName?: string) =>
    asIpc(async () => {
      const qs = albumName ? `?name=${encodeURIComponent(albumName)}` : "";
      return (
        await request<{ data: AtomSidecarMetadata }>(
          `/library/albums/${encodeURIComponent(albumId)}/sidecar-export${qs}`,
        )
      ).data;
    }),

  importAlbumSidecar: (albumId: string, sidecar: AtomSidecarMetadata, albumName?: string) =>
    asIpc(async () => {
      const qs = albumName ? `?name=${encodeURIComponent(albumName)}` : "";
      return (
        await request<{ data: SidecarImportResult }>(
          `/library/albums/${encodeURIComponent(albumId)}/sidecar-import${qs}`,
          json({ sidecar }),
        )
      ).data;
    }),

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

  getLibraryVersion: (force = false) =>
    (force ? refreshCoreInfo() : ensureCoreProtocolCompatible())
      .then((info) => info.libraryVersion ?? null)
      .catch(() => null),
};
