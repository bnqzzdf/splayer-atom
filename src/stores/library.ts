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
import { coreApiOrigin } from "@/core/controlClient";
import { libraryClient } from "@/core/libraryClient";
import { subscribeCoreControlEvent } from "@/core/controlEventClient";

const trackDb = localforage.createInstance({ name: "splayer", storeName: "library" });
const projectionDb = localforage.createInstance({ name: "splayer", storeName: "library_projections" });

const LIKED_IDS_KEY = "liked-ids";
const PERSISTED_PROJECTION_KEYS = [
  "albums",
  "composers",
  "works",
  "performers",
  "boxSets",
  "facets",
] as const;

interface PersistedProjectionEntry<T> {
  version: string;
  origin: string;
  data: T;
}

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

  const MAX_STORE_PROJECTION_CACHE = 32;
  const projectionCache = new Map<string, IpcResponse<unknown>>();
  const inFlightProjections = new Map<string, Promise<IpcResponse<unknown>>>();
  let libraryDataVersion: string | null = null;
  let libraryDataVersionLoaded = false;
  let needsFreshLibraryVersion = false;
  let libraryDataVersionPromise: Promise<string | null> | null = null;
  let lastCoreRevision = 0;

  const resolveLibraryDataVersion = async (): Promise<string | null> => {
    if (!libraryClient.getLibraryVersion) return null;
    if (libraryDataVersionLoaded && !needsFreshLibraryVersion) return libraryDataVersion;
    if (libraryDataVersionPromise) return libraryDataVersionPromise;
    const force = needsFreshLibraryVersion;
    libraryDataVersionPromise = libraryClient
      .getLibraryVersion(force)
      .then((version) => {
        libraryDataVersion = version ?? null;
        libraryDataVersionLoaded = true;
        needsFreshLibraryVersion = false;
        return libraryDataVersion;
      })
      .catch(() => null)
      .finally(() => {
        libraryDataVersionPromise = null;
      });
    return libraryDataVersionPromise;
  };

  const clearPersistedProjections = (): void => {
    if (typeof projectionDb.clear === "function") {
      void projectionDb.clear().catch(() => {});
      return;
    }
    if (typeof projectionDb.removeItem === "function") {
      for (const key of PERSISTED_PROJECTION_KEYS) {
        void projectionDb.removeItem(`proj:${key}`).catch(() => {});
      }
    }
  };

  const invalidateProjectionCache = (baseKey?: string): void => {
    if (!baseKey) {
      projectionCache.clear();
      inFlightProjections.clear();
      libraryDataVersion = null;
      libraryDataVersionLoaded = false;
      needsFreshLibraryVersion = true;
      favoritesLoaded = false;
      favoritesSnapshot.value = null;
      favoritesRequest = null;
      clearPersistedProjections();
      return;
    }
    const suffix = `:${baseKey}`;
    for (const key of projectionCache.keys()) {
      if (key.endsWith(suffix)) projectionCache.delete(key);
    }
    for (const key of inFlightProjections.keys()) {
      if (key.endsWith(suffix)) inFlightProjections.delete(key);
    }
    if (
      PERSISTED_PROJECTION_KEYS.includes(baseKey as (typeof PERSISTED_PROJECTION_KEYS)[number]) &&
      typeof projectionDb.removeItem === "function"
    ) {
      void projectionDb.removeItem(`proj:${baseKey}`).catch(() => {});
    }
  };

  const finalizeLocalMutation = (beforeCoreRevision: number): void => {
    if (lastCoreRevision === beforeCoreRevision) {
      invalidateProjectionCache();
      revision.value++;
    }
  };

  const hasAnyParamValue = (params?: object): boolean =>
    Boolean(
      params &&
        Object.values(params).some((v) =>
          typeof v === "string" ? v.trim().length > 0 : v !== undefined && v !== null && v !== false,
        ),
    );

  const isValidPersistedEntry = <T>(
    raw: unknown,
    version: string,
  ): raw is PersistedProjectionEntry<T> =>
    Boolean(
      raw &&
        typeof raw === "object" &&
        !Array.isArray(raw) &&
        (raw as PersistedProjectionEntry<T>).version === version &&
        (raw as PersistedProjectionEntry<T>).origin === coreApiOrigin &&
        "data" in raw &&
        (raw as PersistedProjectionEntry<T>).data !== undefined,
    );

  const fetchCachedProjection = async <T>(
    baseKey: string,
    fetcher: () => Promise<IpcResponse<T>>,
    options?: { persist?: boolean },
  ): Promise<IpcResponse<T>> => {
    const startRevision = revision.value;
    const key = `${startRevision}:${baseKey}`;
    const cached = projectionCache.get(key) as IpcResponse<T> | undefined;
    if (cached) {
      projectionCache.delete(key);
      projectionCache.set(key, cached as IpcResponse<unknown>);
      return cached;
    }
    const existing = inFlightProjections.get(key) as Promise<IpcResponse<T>> | undefined;
    if (existing) return existing;

    const req = (async () => {
      let version: string | null = null;
      const canPersist = Boolean(options?.persist && libraryClient.getLibraryVersion);
      if (canPersist) {
        version = await resolveLibraryDataVersion();
        if (version && revision.value === startRevision) {
          const stored = await projectionDb
            .getItem<unknown>(`proj:${baseKey}`)
            .catch(() => null);
          if (isValidPersistedEntry<T>(stored, version) && revision.value === startRevision) {
            const hit: IpcResponse<T> = { success: true, data: stored.data };
            if (projectionCache.size >= MAX_STORE_PROJECTION_CACHE) {
              const oldest = projectionCache.keys().next().value;
              if (oldest !== undefined) projectionCache.delete(oldest);
            }
            projectionCache.set(key, hit as IpcResponse<unknown>);
            return hit;
          }
        }
      }

      const res = await fetcher();
      if (res.success && res.data !== undefined && revision.value === startRevision) {
        if (projectionCache.size >= MAX_STORE_PROJECTION_CACHE) {
          const oldest = projectionCache.keys().next().value;
          if (oldest !== undefined) projectionCache.delete(oldest);
        }
        projectionCache.set(key, res as IpcResponse<unknown>);
        if (canPersist) {
          const persistVersion = version ?? (await resolveLibraryDataVersion());
          if (persistVersion && revision.value === startRevision) {
            void projectionDb
              .setItem(`proj:${baseKey}`, {
                version: persistVersion,
                origin: coreApiOrigin,
                data: toRaw(res.data),
              })
              .catch(() => {});
          }
        }
      }
      return res;
    })().finally(() => {
      if (inFlightProjections.get(key) === req) {
        inFlightProjections.delete(key);
      }
    });
    inFlightProjections.set(key, req as Promise<IpcResponse<unknown>>);
    return req;
  };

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
    const before = lastCoreRevision;
    const result = await libraryClient.removeScanDir(dir);
    if (!result.success) return;
    scanDirs.value = scanDirs.value.filter((d) => d !== dir);
    if (scanning.value) {
      scanProgressVersion++;
      scanning.value = false;
      scanProgress.value = null;
    }
    tracksStale = true;
    finalizeLocalMutation(before);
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
        invalidateProjectionCache("metadataStatus");
        if (trackConsumers > 0 && tracksStale) void refreshTracksProjection();
      } else if (data.phase === "error") {
        scanning.value = false;
        scanProgress.value = null;
      }
    });
    unsubscribeLibraryChanged = subscribeCoreControlEvent("libraryChanged", (data) => {
      const hasNewCoreRev = data.revision > 0 && data.revision !== lastCoreRevision;
      const hasNewVersion =
        typeof data.libraryVersion === "string" &&
        data.libraryVersion.length > 0 &&
        data.libraryVersion !== libraryDataVersion;
      if (!hasNewCoreRev && !hasNewVersion && lastCoreRevision > 0) return;
      if (data.revision > 0) lastCoreRevision = data.revision;
      invalidateProjectionCache();
      if (typeof data.libraryVersion === "string" && data.libraryVersion) {
        libraryDataVersion = data.libraryVersion;
        libraryDataVersionLoaded = true;
        needsFreshLibraryVersion = false;
      }
      revision.value++;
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
    hasAnyParamValue(params)
      ? libraryClient.getAlbums(params)
      : fetchCachedProjection("albums", () => libraryClient.getAlbums(), { persist: true });

  const getFilteredTracks = (params: LibraryFilterParams): Promise<IpcResponse<Track[]>> =>
    libraryClient.getTracks(params);

  const getArtistList = (): Promise<IpcResponse<ArtistSummary[]>> => libraryClient.getArtists();

  const getComposers = (
    params?: Pick<LibraryFilterParams, "q" | "period" | "sort" | "order">,
  ): Promise<IpcResponse<ComposerSummary[]>> => {
    if (!libraryClient.getComposers) return Promise.resolve({ success: false, error: "UNSUPPORTED" });
    return hasAnyParamValue(params)
      ? libraryClient.getComposers(params)
      : fetchCachedProjection("composers", () => libraryClient.getComposers!(), { persist: true });
  };

  const getComposerDetail = (id: string): Promise<IpcResponse<ComposerDetail>> =>
    libraryClient.getComposerDetail
      ? fetchCachedProjection(`composerDetail:${id}`, () => libraryClient.getComposerDetail!(id))
      : Promise.resolve({ success: false, error: "UNSUPPORTED" });

  const getWorks = (params?: LibraryFilterParams): Promise<IpcResponse<WorkSummary[]>> => {
    if (!libraryClient.getWorks) return Promise.resolve({ success: false, error: "UNSUPPORTED" });
    return hasAnyParamValue(params)
      ? libraryClient.getWorks(params)
      : fetchCachedProjection("works", () => libraryClient.getWorks!(), { persist: true });
  };

  const getWorkDetail = (id: string): Promise<IpcResponse<WorkDetail>> =>
    libraryClient.getWorkDetail
      ? fetchCachedProjection(`workDetail:${id}`, () => libraryClient.getWorkDetail!(id))
      : Promise.resolve({ success: false, error: "UNSUPPORTED" });

  const getPerformers = (params?: {
    role?: ClassicalPersonRole;
    q?: string;
    sort?: string;
    order?: "asc" | "desc";
  }): Promise<IpcResponse<PerformerSummary[]>> => {
    if (!libraryClient.getPerformers) return Promise.resolve({ success: false, error: "UNSUPPORTED" });
    return hasAnyParamValue(params)
      ? libraryClient.getPerformers(params)
      : fetchCachedProjection("performers", () => libraryClient.getPerformers!(), {
          persist: true,
        });
  };

  const getPerformerDetail = (id: string): Promise<IpcResponse<PerformerDetail>> =>
    libraryClient.getPerformerDetail
      ? fetchCachedProjection(`performerDetail:${id}`, () => libraryClient.getPerformerDetail!(id))
      : Promise.resolve({ success: false, error: "UNSUPPORTED" });

  const getFacets = (params?: LibraryFilterParams): Promise<IpcResponse<LibraryFacets>> => {
    if (!libraryClient.getFacets) return Promise.resolve({ success: false, error: "UNSUPPORTED" });
    return hasAnyParamValue(params)
      ? libraryClient.getFacets(params)
      : fetchCachedProjection("facets", () => libraryClient.getFacets!(), { persist: true });
  };

  const getAlbumClassical = (
    albumId: string,
    albumName?: string,
  ): Promise<IpcResponse<AlbumClassicalDetail>> =>
    libraryClient.getAlbumClassical
      ? fetchCachedProjection(`albumClassical:${albumId}:${albumName ?? ""}`, () =>
          libraryClient.getAlbumClassical!(albumId, albumName),
        )
      : Promise.resolve({ success: false, error: "UNSUPPORTED" });

  const getMetadataStatus = (): Promise<IpcResponse<LocalMetadataStatus>> => {
    if (!libraryClient.getMetadataStatus) {
      return Promise.resolve({ success: false, error: "UNSUPPORTED" });
    }
    return fetchCachedProjection("metadataStatus", () => libraryClient.getMetadataStatus!());
  };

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

  const batchEditMetadata = async (
    request: BatchMetadataEditRequest,
  ): Promise<IpcResponse<BatchMetadataEditResult>> => {
    if (!libraryClient.batchEditMetadata) {
      return { success: false, error: "UNSUPPORTED" };
    }
    const before = lastCoreRevision;
    const res = await libraryClient.batchEditMetadata(request);
    if (res.success) finalizeLocalMutation(before);
    return res;
  };

  const resetMetadataOverride = async (trackId: string): Promise<IpcResponse> => {
    if (!libraryClient.resetMetadataOverride) {
      return { success: false, error: "UNSUPPORTED" };
    }
    const before = lastCoreRevision;
    const res = await libraryClient.resetMetadataOverride(trackId);
    if (res.success) finalizeLocalMutation(before);
    return res;
  };

  const getMetadataAudit = (
    issue?: MetadataAuditIssue,
    force = false,
  ): Promise<IpcResponse<MetadataAuditResult>> => {
    if (!libraryClient.getMetadataAudit) {
      return Promise.resolve({ success: false, error: "UNSUPPORTED" });
    }
    const key = `audit:${issue ?? "all"}`;
    if (force) invalidateProjectionCache(key);
    return fetchCachedProjection(key, () => libraryClient.getMetadataAudit!(issue));
  };

  const identifyAlbumMusicBrainz = (
    albumId: string,
    albumName?: string,
  ): Promise<IpcResponse<MusicBrainzIdentifyResponse>> =>
    libraryClient.identifyAlbumMusicBrainz
      ? libraryClient.identifyAlbumMusicBrainz(albumId, albumName)
      : Promise.resolve({ success: false, error: "UNSUPPORTED" });

  const applyMusicBrainzIdentification = async (
    albumId: string,
    request: MusicBrainzApplyRequest,
  ): Promise<IpcResponse<BatchMetadataEditResult>> => {
    if (!libraryClient.applyMusicBrainzIdentification) {
      return { success: false, error: "UNSUPPORTED" };
    }
    const before = lastCoreRevision;
    const res = await libraryClient.applyMusicBrainzIdentification(albumId, request);
    if (res.success) finalizeLocalMutation(before);
    return res;
  };

  const getBoxSets = (params?: {
    q?: string;
    sort?: string;
    order?: "asc" | "desc";
  }): Promise<IpcResponse<BoxSetSummary[]>> => {
    if (!libraryClient.getBoxSets) return Promise.resolve({ success: false, error: "UNSUPPORTED" });
    return hasAnyParamValue(params)
      ? libraryClient.getBoxSets(params)
      : fetchCachedProjection("boxSets", () => libraryClient.getBoxSets!(), { persist: true });
  };

  const getBoxSetDetail = (id: string): Promise<IpcResponse<BoxSetDetail>> =>
    libraryClient.getBoxSetDetail
      ? fetchCachedProjection(`boxSetDetail:${id}`, () => libraryClient.getBoxSetDetail!(id))
      : Promise.resolve({ success: false, error: "UNSUPPORTED" });

  const setBoxSetOverride = async (
    request: BoxSetOverrideRequest,
  ): Promise<IpcResponse<BoxSetSummary[]>> => {
    if (!libraryClient.setBoxSetOverride) {
      return { success: false, error: "UNSUPPORTED" };
    }
    const before = lastCoreRevision;
    const res = await libraryClient.setBoxSetOverride(request);
    if (res.success) finalizeLocalMutation(before);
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
    const before = lastCoreRevision;
    const res = await libraryClient.importAlbumSidecar(albumId, sidecar, albumName);
    if (res.success) finalizeLocalMutation(before);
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
    loadLikes,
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
