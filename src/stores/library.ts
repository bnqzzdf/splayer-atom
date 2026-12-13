import localforage from "localforage";
import type { Track, Artist, IpcResponse } from "@shared/types/player";
import type {
  AlbumClassicalDetail,
  AlbumSummary,
  ArtistSummary,
  AtomSidecarMetadata,
  BatchMetadataEditRequest,
  BatchMetadataEditResult,
  BoxSetDetail,
  BoxSetOverrideRequest,
  BoxSetSummary,
  ClassicalPersonRole,
  ComposerDetail,
  ComposerSummary,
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
  WorkSummary,
} from "@shared/types/library";
import type { Collection } from "@/types/collection";
import type { ArtistProfile, CoverItem } from "@/types/artist";
import { libraryClient } from "@/core/libraryClient";
import { subscribeCoreControlEvent } from "@/core/controlEventClient";

const trackDb = localforage.createInstance({ name: "splayer", storeName: "library" });

const LIKED_IDS_KEY = "liked-ids";

export type LibraryLoadState = "idle" | "loading" | "success" | "error";

export const useLibraryStore = defineStore("library", () => {
  const tracks = shallowRef<Track[]>([]);
  const tracksLoadState = ref<LibraryLoadState>("idle");
  const tracksLoadError = ref<string | null>(null);
  const scanDirs = ref<string[]>([]);
  const scanDirsLoadState = ref<LibraryLoadState>("idle");
  let scanDirsRequest: Promise<void> | null = null;
  let scanDirsEventVersion = 0;
  const scanning = ref(false);
  const scanProgress = ref<ScanProgress | null>(null);
  let scanProgressVersion = 0;
  const initialized = ref(false);
  const revision = ref(0);
  let tracksStale = true;
  let trackConsumers = 0;
  let tracksRequest: Promise<void> | null = null;
  const artistAvatars = shallowRef<Record<string, string>>({});
  const metadataRefreshDismissed = ref(false);
  const likedOrderedIds = shallowRef<string[]>([]);
  const likedIdSet = shallowRef<Set<string>>(new Set());
  let likesLoaded = false;
  let likesRequest: Promise<void> | null = null;
  const favoriteKeys = shallowRef<Set<string>>(new Set());
  const favoritesSnapshot = shallowRef<LocalFavoritesSnapshot | null>(null);
  let favoritesLoaded = false;
  let favoritesRequest: Promise<LocalFavoritesSnapshot | null> | null = null;

  const favoriteKey = (entityType: LibraryFavoriteEntityType, entityId: string): string =>
    `${entityType}:${entityId}`;

  const applyFavoriteItems = (items: LibraryFavoriteItem[]): void => {
    favoriteKeys.value = new Set(items.map((item) => favoriteKey(item.entityType, item.entityId)));
  };

  const loadFavorites = async (force = false): Promise<LocalFavoritesSnapshot | null> => {
    if (!libraryClient.getFavorites) return null;
    if (favoritesLoaded && !force && favoritesSnapshot.value) return favoritesSnapshot.value;
    if (favoritesRequest && !force) return favoritesRequest;
    const req = (async () => {
      const result = await libraryClient.getFavorites!();
      if (!result.success || !result.data) return favoritesSnapshot.value;
      favoritesSnapshot.value = result.data;
      applyFavoriteItems(result.data.items);
      favoritesLoaded = true;
      return result.data;
    })().finally(() => {
      if (favoritesRequest === req) favoritesRequest = null;
    });
    favoritesRequest = req;
    return req;
  };

  const isFavorite = (entityType: LibraryFavoriteEntityType, entityId: string): boolean => {
    if (!entityId) return false;
    if (!favoritesLoaded && !favoritesRequest && libraryClient.getFavorites) {
      void loadFavorites();
    }
    return favoriteKeys.value.has(favoriteKey(entityType, entityId));
  };

  const toggleFavorite = async (
    entityType: LibraryFavoriteEntityType,
    entityId: string,
  ): Promise<boolean> => {
    if (!entityId || !libraryClient.setEntityFavorite) return false;
    if (!favoritesLoaded) await loadFavorites();
    const key = favoriteKey(entityType, entityId);
    const nextLiked = !favoriteKeys.value.has(key);
    const result = await libraryClient.setEntityFavorite(entityType, entityId, nextLiked);
    if (!result.success || !result.data) {
      throw new Error(result.error ?? "LIBRARY_FAVORITE_FAILED");
    }
    applyFavoriteItems(result.data);
    favoritesSnapshot.value = null;
    favoritesLoaded = true;
    return nextLiked;
  };

  const applyLikedIds = (ids: string[]): void => {
    likedOrderedIds.value = [...ids];
    likedIdSet.value = new Set(ids);
  };

  const isLiked = (trackId: string): boolean => {
    if (!likesLoaded && !likesRequest) void loadLikes();
    return likedIdSet.value.has(trackId);
  };

  const toggleLike = async (trackId: string): Promise<boolean> => {
    if (!trackId) return false;
    await loadLikes();
    const liked = !likedIdSet.value.has(trackId);
    const result = await libraryClient.setTrackLiked(trackId, liked);
    if (!result.success || !result.data) {
      throw new Error(result.error ?? "LIBRARY_LIKE_FAILED");
    }
    applyLikedIds(result.data);
    return liked;
  };

  const normalizeArtistName = (name: string): string => name.trim().toLowerCase();

  const getArtistAvatar = (artistName: string): string | undefined => {
    const key = normalizeArtistName(artistName);
    if (!key) return;
    return artistAvatars.value[key];
  };

  const setArtistAvatar = (artistName: string, avatar: string): void => {
    const key = normalizeArtistName(artistName);
    if (!key || !avatar) return;
    if (artistAvatars.value[key] === avatar) return;
    artistAvatars.value = { ...artistAvatars.value, [key]: avatar };
  };

  const loadArtistAvatars = async (artistNames: string[]): Promise<void> => {
    const names = artistNames.filter((name) => !artistAvatars.value[normalizeArtistName(name)]);
    if (!names.length) return;
    const res = await libraryClient.prefetchArtistAvatars(names).catch(() => null);
    if (!res?.success || !res.data) return;
    const patch: Record<string, string> = {};
    for (const [key, avatar] of Object.entries(res.data)) {
      if (avatar) patch[key] = avatar;
    }
    if (Object.keys(patch).length > 0) {
      artistAvatars.value = { ...artistAvatars.value, ...patch };
    }
  };

  const cacheTracks = (items: Track[]): void => {
    trackDb.setItem("tracks", toRaw(items)).catch(() => {});
  };

  const loadLikes = async (): Promise<void> => {
    if (likesLoaded) return;
    if (likesRequest) return likesRequest;
    likesRequest = (async () => {
      const legacyLiked = await trackDb.getItem<string[]>(LIKED_IDS_KEY).catch(() => null);
      const previousIds = likedOrderedIds.value;
      const result =
        Array.isArray(legacyLiked) && legacyLiked.length > 0
          ? await libraryClient.importLikedTrackIds(legacyLiked)
          : await libraryClient.getLikedTrackIds();
      if (!result.success || !result.data) return;
      if (previousIds === likedOrderedIds.value) applyLikedIds(result.data);
      likesLoaded = true;
      if (Array.isArray(legacyLiked)) void trackDb.removeItem(LIKED_IDS_KEY).catch(() => {});
    })().finally(() => {
      likesRequest = null;
    });
    return likesRequest;
  };

  const loadScanDirs = (): Promise<void> => {
    if (scanDirsRequest) return scanDirsRequest;
    scanDirsLoadState.value = "loading";
    const version = scanDirsEventVersion;
    scanDirsRequest = libraryClient
      .getScanDirs()
      .then((result) => {
        if (version !== scanDirsEventVersion) return;
        if (result.success && result.data) {
          scanDirs.value = result.data;
          scanDirsLoadState.value = "success";
        } else {
          scanDirsLoadState.value = "error";
        }
      })
      .finally(() => {
        scanDirsRequest = null;
      });
    return scanDirsRequest;
  };

  const syncScanProgress = async (): Promise<void> => {
    const version = scanProgressVersion;
    const result = await libraryClient.getScanProgress();
    if (version !== scanProgressVersion || !result.success || !result.data) return;
    scanning.value = result.data.phase === "scanning";
    scanProgress.value = scanning.value ? result.data : null;
  };

  const startScan = async (incremental = true): Promise<void> => {
    if (scanning.value) return;
    const version = ++scanProgressVersion;
    scanning.value = true;
    scanProgress.value = { phase: "scanning", stage: "discovering", total: 0, scanned: 0 };
    const res = await libraryClient.scan(incremental);
    if (!res.success && version === scanProgressVersion) {
      scanning.value = false;
      scanProgress.value = null;
      void syncScanProgress();
    }
  };

  const cancelScan = async (): Promise<void> => {
    const result = await libraryClient.cancelScan();
    if (result.success && scanning.value) {
      scanProgressVersion++;
      await syncScanProgress();
    }
  };

  const addScanDir = async (
    requestedDir: string,
  ): Promise<{ success: boolean; error?: string }> => {
    const dir = requestedDir.trim();
    if (!dir) return { success: false, error: "empty" };
    const res = await libraryClient.addScanDir(dir);
    if (!res.success || !res.data) return res;

    const newDir = res.data as string;
    if (!scanDirs.value.includes(newDir)) {
      scanDirs.value = [...scanDirs.value, newDir];
    }
    return res;
  };

  const removeScanDir = async (dir: string): Promise<void> => {
    const result = await libraryClient.removeScanDir(dir);
    if (!result.success) return;
    scanDirs.value = scanDirs.value.filter((d) => d !== dir);
    if (scanning.value) {
      scanProgressVersion++;
      scanning.value = false;
      scanProgress.value = null;
    }
    tracksStale = true;
    if (trackConsumers > 0) await refreshTracksProjection();
  };

  let unsubscribe: (() => void) | null = null;
  let unsubscribeLibraryChanged: (() => void) | null = null;
  let unsubscribeLibraryRootsChanged: (() => void) | null = null;
  let unsubscribeLibraryLikesChanged: (() => void) | null = null;

  const refreshTracksProjection = (): Promise<void> => {
    if (tracksRequest) return tracksRequest;
    tracksRequest = (async () => {
      tracksLoadState.value = "loading";
      tracksLoadError.value = null;
      if (!initialized.value) {
        const cached = await trackDb.getItem<Track[]>("tracks").catch(() => null);
        if (cached?.length) tracks.value = cached;
      }
      const requestedRevision = revision.value;
      const res = await libraryClient.getTracks();
      if (!res.success || !res.data) {
        tracksLoadState.value = "error";
        tracksLoadError.value = res.error ?? "LIBRARY_LOAD_FAILED";
        return;
      }
      tracks.value = res.data;
      tracksStale = revision.value !== requestedRevision;
      cacheTracks(res.data);
      tracksLoadState.value = "success";
    })().finally(() => {
      initialized.value = true;
      tracksRequest = null;
      if (
        tracksStale &&
        trackConsumers > 0 &&
        !scanning.value &&
        tracksLoadState.value === "success"
      ) {
        void refreshTracksProjection();
      }
    });
    return tracksRequest;
  };

  const watchTracks = (): (() => void) => {
    trackConsumers++;
    void loadLikes();
    if (!initialized.value || tracksStale || tracksLoadState.value === "error") {
      void refreshTracksProjection();
    }
    let active = true;
    return () => {
      if (!active) return;
      active = false;
      trackConsumers = Math.max(0, trackConsumers - 1);
    };
  };

  const subscribeScanProgress = (): void => {
    if (unsubscribe) return;
    unsubscribe = subscribeCoreControlEvent("libraryScanProgress", (data) => {
      scanProgressVersion++;
      scanProgress.value = data;
      if (data.phase === "scanning") {
        scanning.value = true;
      } else if (data.phase === "done") {
        scanning.value = false;
        scanProgress.value = null;
        if (trackConsumers > 0 && tracksStale) void refreshTracksProjection();
      } else if (data.phase === "error") {
        scanning.value = false;
        scanProgress.value = null;
      }
    });
    unsubscribeLibraryChanged = subscribeCoreControlEvent("libraryChanged", (data) => {
      revision.value = data.revision;
      tracksStale = true;
      if (!scanning.value && trackConsumers > 0) void refreshTracksProjection();
    });
    unsubscribeLibraryRootsChanged = subscribeCoreControlEvent("libraryRootsChanged", (data) => {
      scanDirsEventVersion++;
      scanDirs.value = [...data.paths];
      scanDirsLoadState.value = "success";
    });
    unsubscribeLibraryLikesChanged = subscribeCoreControlEvent("libraryLikesChanged", ({ ids }) => {
      applyLikedIds(ids);
    });
  };

  const unsubscribeScanProgress = (): void => {
    unsubscribe?.();
    unsubscribe = null;
    unsubscribeLibraryChanged?.();
    unsubscribeLibraryChanged = null;
    unsubscribeLibraryRootsChanged?.();
    unsubscribeLibraryRootsChanged = null;
    unsubscribeLibraryLikesChanged?.();
    unsubscribeLibraryLikesChanged = null;
  };

  const applyTrackUpdates = (updates: Track[]): void => {
    if (updates.length === 0) return;
    const byId = new Map(updates.map((item) => [item.id, item]));
    if (!tracks.value.some((item) => byId.has(item.id))) return;
    tracks.value = tracks.value.map((item) => byId.get(item.id) ?? item);
    cacheTracks(tracks.value);
  };

  const getAlbumList = (params?: LibraryFilterParams): Promise<IpcResponse<AlbumSummary[]>> =>
    params ? libraryClient.getAlbums(params) : libraryClient.getAlbums();

  const getFilteredTracks = (params: LibraryFilterParams): Promise<IpcResponse<Track[]>> =>
    libraryClient.getTracks(params);

  const getArtistList = (): Promise<IpcResponse<ArtistSummary[]>> => libraryClient.getArtists();

  const getComposers = (
    params?: Pick<LibraryFilterParams, "q" | "period" | "sort" | "order">,
  ): Promise<IpcResponse<ComposerSummary[]>> =>
    libraryClient.getComposers
      ? libraryClient.getComposers(params)
      : Promise.resolve({ success: false, error: "UNSUPPORTED" });

  const getComposerDetail = (id: string): Promise<IpcResponse<ComposerDetail>> =>
    libraryClient.getComposerDetail
      ? libraryClient.getComposerDetail(id)
      : Promise.resolve({ success: false, error: "UNSUPPORTED" });

  const getWorks = (params?: LibraryFilterParams): Promise<IpcResponse<WorkSummary[]>> =>
    libraryClient.getWorks
      ? libraryClient.getWorks(params)
      : Promise.resolve({ success: false, error: "UNSUPPORTED" });

  const getWorkDetail = (id: string): Promise<IpcResponse<WorkDetail>> =>
    libraryClient.getWorkDetail
      ? libraryClient.getWorkDetail(id)
      : Promise.resolve({ success: false, error: "UNSUPPORTED" });

  const getPerformers = (params?: {
    role?: ClassicalPersonRole;
    q?: string;
    sort?: string;
    order?: "asc" | "desc";
  }): Promise<IpcResponse<PerformerSummary[]>> =>
    libraryClient.getPerformers
      ? libraryClient.getPerformers(params)
      : Promise.resolve({ success: false, error: "UNSUPPORTED" });

  const getPerformerDetail = (id: string): Promise<IpcResponse<PerformerDetail>> =>
    libraryClient.getPerformerDetail
      ? libraryClient.getPerformerDetail(id)
      : Promise.resolve({ success: false, error: "UNSUPPORTED" });

  const getFacets = (params?: LibraryFilterParams): Promise<IpcResponse<LibraryFacets>> =>
    libraryClient.getFacets
      ? libraryClient.getFacets(params)
      : Promise.resolve({ success: false, error: "UNSUPPORTED" });

  const getAlbumClassical = (
    albumId: string,
    albumName?: string,
  ): Promise<IpcResponse<AlbumClassicalDetail>> =>
    libraryClient.getAlbumClassical
      ? libraryClient.getAlbumClassical(albumId, albumName)
      : Promise.resolve({ success: false, error: "UNSUPPORTED" });

  const getMetadataStatus = (): Promise<IpcResponse<LocalMetadataStatus>> =>
    libraryClient.getMetadataStatus
      ? libraryClient.getMetadataStatus()
      : Promise.resolve({ success: false, error: "UNSUPPORTED" });

  const quickSearch = (
    query: string,
    limit?: number,
  ): Promise<IpcResponse<LocalQuickSearchResult>> =>
    libraryClient.quickSearch
      ? libraryClient.quickSearch(query, limit)
      : Promise.resolve({ success: false, error: "UNSUPPORTED" });

  const dismissMetadataRefresh = (): void => {
    metadataRefreshDismissed.value = true;
  };

  const batchEditMetadata = (
    request: BatchMetadataEditRequest,
  ): Promise<IpcResponse<BatchMetadataEditResult>> =>
    libraryClient.batchEditMetadata
      ? libraryClient.batchEditMetadata(request)
      : Promise.resolve({ success: false, error: "UNSUPPORTED" });

  const resetMetadataOverride = (trackId: string): Promise<IpcResponse> =>
    libraryClient.resetMetadataOverride
      ? libraryClient.resetMetadataOverride(trackId)
      : Promise.resolve({ success: false, error: "UNSUPPORTED" });

  const getMetadataAudit = (issue?: MetadataAuditIssue): Promise<IpcResponse<MetadataAuditResult>> =>
    libraryClient.getMetadataAudit
      ? libraryClient.getMetadataAudit(issue)
      : Promise.resolve({ success: false, error: "UNSUPPORTED" });

  const identifyAlbumMusicBrainz = (
    albumId: string,
    albumName?: string,
  ): Promise<IpcResponse<MusicBrainzIdentifyResponse>> =>
    libraryClient.identifyAlbumMusicBrainz
      ? libraryClient.identifyAlbumMusicBrainz(albumId, albumName)
      : Promise.resolve({ success: false, error: "UNSUPPORTED" });

  const applyMusicBrainzIdentification = (
    albumId: string,
    request: MusicBrainzApplyRequest,
  ): Promise<IpcResponse<BatchMetadataEditResult>> =>
    libraryClient.applyMusicBrainzIdentification
      ? libraryClient.applyMusicBrainzIdentification(albumId, request)
      : Promise.resolve({ success: false, error: "UNSUPPORTED" });

  const getBoxSets = (params?: {
    q?: string;
    sort?: string;
    order?: "asc" | "desc";
  }): Promise<IpcResponse<BoxSetSummary[]>> =>
    libraryClient.getBoxSets
      ? libraryClient.getBoxSets(params)
      : Promise.resolve({ success: false, error: "UNSUPPORTED" });

  const getBoxSetDetail = (id: string): Promise<IpcResponse<BoxSetDetail>> =>
    libraryClient.getBoxSetDetail
      ? libraryClient.getBoxSetDetail(id)
      : Promise.resolve({ success: false, error: "UNSUPPORTED" });

  const setBoxSetOverride = async (
    request: BoxSetOverrideRequest,
  ): Promise<IpcResponse<BoxSetSummary[]>> => {
    if (!libraryClient.setBoxSetOverride) {
      return { success: false, error: "UNSUPPORTED" };
    }
    const res = await libraryClient.setBoxSetOverride(request);
    if (res.success) revision.value++;
    return res;
  };

  const exportAlbumSidecar = (
    albumId: string,
    albumName?: string,
  ): Promise<IpcResponse<AtomSidecarMetadata>> =>
    libraryClient.exportAlbumSidecar
      ? libraryClient.exportAlbumSidecar(albumId, albumName)
      : Promise.resolve({ success: false, error: "UNSUPPORTED" });

  const importAlbumSidecar = async (
    albumId: string,
    sidecar: AtomSidecarMetadata,
    albumName?: string,
  ): Promise<IpcResponse<SidecarImportResult>> => {
    if (!libraryClient.importAlbumSidecar) {
      return { success: false, error: "UNSUPPORTED" };
    }
    const res = await libraryClient.importAlbumSidecar(albumId, sidecar, albumName);
    if (res.success) revision.value++;
    return res;
  };

  const getAlbumCollection = async (
    albumId: string,
    albumName?: string,
  ): Promise<Collection | null> => {
    const res = await libraryClient.getAlbumTracks(albumId, albumName);
    if (!res.success || !res.data?.length) return null;
    const albumTracks = res.data;
    const resolvedName = albumTracks[0]?.album?.name ?? albumName ?? albumId;
    const artistMap = new Map<string, Artist>();
    for (const t of albumTracks) {
      for (const a of t.artists) {
        const key = a.name.toLowerCase();
        if (!artistMap.has(key)) artistMap.set(key, a);
      }
    }
    return {
      id: albumId,
      type: "album",
      source: "local",
      title: resolvedName,
      cover: albumTracks.find((t) => t.cover)?.cover,
      artists: [...artistMap.values()],
      tracks: albumTracks,
      trackCount: albumTracks.length,
    };
  };

  const getArtistProfile = async (artistName: string): Promise<ArtistProfile | null> => {
    const name = artistName.trim();
    if (!name) return null;
    const res = await libraryClient.getArtistTracks(name);
    if (!res.success || !res.data?.length) return null;
    const artistTracks = res.data;
    const albumMap = new Map<string, { name: string; cover?: string; count: number }>();
    for (const t of artistTracks) {
      if (!t.album?.name) continue;
      const key = t.album.id ?? t.album.name;
      const existing = albumMap.get(key);
      if (existing) {
        existing.count++;
        if (!existing.cover && t.cover) existing.cover = t.cover;
      } else {
        albumMap.set(key, { name: t.album.name, cover: t.cover, count: 1 });
      }
    }
    const albums: CoverItem[] = [...albumMap.entries()].map(([albumId, info]) => ({
      id: albumId,
      title: info.name,
      cover: info.cover,
      trackCount: info.count,
    }));
    return {
      id: encodeURIComponent(name),
      name,
      avatar: getArtistAvatar(name),
      source: "local",
      tracks: artistTracks,
      albums,
      trackCount: artistTracks.length,
      albumCount: albums.length,
    };
  };

  subscribeScanProgress();
  onScopeDispose(unsubscribeScanProgress);

  return {
    tracks,
    tracksLoadState,
    tracksLoadError,
    scanDirs,
    scanDirsLoadState,
    scanning,
    scanProgress,
    initialized,
    revision,
    artistAvatars,
    likedOrderedIds,
    likedIdSet,
    isLiked,
    toggleLike,
    favoriteKeys,
    favoritesSnapshot,
    loadFavorites,
    isFavorite,
    toggleFavorite,
    load: refreshTracksProjection,
    loadScanDirs,
    syncScanProgress,
    watchTracks,
    startScan,
    cancelScan,
    addScanDir,
    removeScanDir,
    subscribeScanProgress,
    unsubscribeScanProgress,
    applyTrackUpdates,
    getArtistAvatar,
    setArtistAvatar,
    loadArtistAvatars,
    getArtistList,
    getAlbumList,
    getFilteredTracks,
    getComposers,
    getComposerDetail,
    getWorks,
    getWorkDetail,
    getPerformers,
    getPerformerDetail,
    getFacets,
    getAlbumClassical,
    getMetadataStatus,
    quickSearch,
    metadataRefreshDismissed,
    dismissMetadataRefresh,
    batchEditMetadata,
    resetMetadataOverride,
    getMetadataAudit,
    identifyAlbumMusicBrainz,
    applyMusicBrainzIdentification,
    getBoxSets,
    getBoxSetDetail,
    setBoxSetOverride,
    exportAlbumSidecar,
    importAlbumSidecar,
    getAlbumCollection,
    getArtistProfile,
  };
});
