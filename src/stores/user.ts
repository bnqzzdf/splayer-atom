import localforage from "localforage";
import type { Album, Artist, Playlist, Track } from "@shared/types/player";
import type { UserProfile, UserSubcount } from "@/types/user";
import { clearNeteaseSession, NeteaseApiError, onNeteaseAuthFailure } from "@/apis/netease";
import { isExplicitNeteaseAuthFailure } from "@/apis/neteaseAuth";
import {
  fetchLoginStatus,
  refreshLogin as refreshLoginApi,
  logoutNetease,
} from "@/apis/login/netease";
import {
  fetchLikelist,
  fetchSubcount,
  fetchUserAlbums,
  fetchUserArtists,
  fetchUserLevel,
  fetchUserPlaylists,
  toggleLikeSong,
} from "@/apis/user/netease";
import {
  fetchPlaylist,
  createPlaylist as apiCreatePlaylist,
  deletePlaylist as apiDeletePlaylist,
  updatePlaylistName,
  updatePlaylistDesc,
  addToPlaylist,
  removeFromPlaylist,
  subscribePlaylist,
} from "@/apis/playlist/netease";
import { subscribeAlbum } from "@/apis/album/netease";
import { subscribeArtist } from "@/apis/artist/netease";
import { fetchUserCloud, deleteCloudSongs } from "@/apis/cloud/netease";
import { useProviderSessionsStore } from "./providerSessions";
import { toast } from "@/composables/useToast";
import i18n from "@/i18n";

const REFRESH_INTERVAL_MS = 24 * 60 * 60 * 1000;

const LIKED_PLAYLIST_CACHE_KEY = "liked-playlist";
const LIKED_SONG_IDS_CACHE_KEY = "liked-song-ids";
const PLAYLISTS_CACHE_KEY = "playlists";
const CLOUD_CACHE_KEY = "cloud-tracks";

interface LikedPlaylistCache {
  playlistId: string;
  tracks: Track[];
  cachedAt: number;
}

interface LikedSongIdsCache {
  userId: number;
  ids: string[];
  cachedAt: number;
}

interface PlaylistsCache {
  userId: number;
  playlists: Playlist[];
  cachedAt: number;
}

interface CloudCache {
  userId: number;
  tracks: Track[];
  count: number;
  size: number;
  maxSize: number;
  cachedAt: number;
}

const cacheDb = localforage.createInstance({ name: "splayer", storeName: "user-cache" });

const EMPTY_SUBCOUNT: UserSubcount = {
  createdPlaylistCount: 0,
  subPlaylistCount: 0,
  artistCount: 0,
};

export const useUserStore = defineStore(
  "user",
  () => {
    const providerSessions = useProviderSessionsStore();
    const profile = ref<UserProfile | null>(null);
    const lastRefreshAt = ref<number>(0);
    let lastRefreshAttemptAt = 0;
    let statusRequestId = 0;
    let invalidationPromise: Promise<void> | null = null;
    const isLoggedIn = computed(() => providerSessions.isAuthenticated("netease"));
    const playlists = shallowRef<Playlist[]>([]);
    const likedSongIds = shallowRef<Set<string>>(new Set());
    const albums = shallowRef<Album[]>([]);
    const artists = shallowRef<Artist[]>([]);
    const level = ref<number | undefined>(undefined);
    const subcount = ref<UserSubcount>(EMPTY_SUBCOUNT);
    const likedPlaylistTracks = shallowRef<Track[]>([]);
    const likedPlaylistLoading = ref(false);
    let currentLikedPlaylistId: string | null = null;
    let likedPlaylistAbort: AbortController | null = null;

    const cloudTracks = shallowRef<Track[]>([]);
    const cloudCount = ref(0);
    const cloudSize = ref(0);
    const cloudMaxSize = ref(0);
    const cloudLoading = ref(false);
    let cloudAbort: AbortController | null = null;

    const likedPlaylistId = computed<string | null>(() => playlists.value[0]?.id ?? null);

    const createdPlaylists = computed<Playlist[]>(() => {
      const n = subcount.value.createdPlaylistCount || 0;
      if (n <= 0) return playlists.value.slice(0, 1);
      return playlists.value.slice(0, n);
    });

    const subscribedPlaylists = computed<Playlist[]>(() => {
      const n = subcount.value.createdPlaylistCount || 0;
      return playlists.value.slice(n > 0 ? n : 1);
    });

    const isLiked = (trackId: string): boolean => likedSongIds.value.has(trackId);

    const persistLikedSongIds = (): void => {
      const userId = profile.value?.userId;
      if (!userId) return;
      const payload: LikedSongIdsCache = {
        userId,
        ids: [...likedSongIds.value],
        cachedAt: Date.now(),
      };
      cacheDb.setItem(LIKED_SONG_IDS_CACHE_KEY, payload).catch(() => {});
    };

    const hasSameLikedSongIds = (ids: Iterable<string>): boolean => {
      const next = new Set(ids);
      if (next.size !== likedSongIds.value.size) return false;
      for (const id of next) {
        if (!likedSongIds.value.has(id)) return false;
      }
      return true;
    };

    const applyLikedSongIds = (ids: Iterable<string>): void => {
      const next = [...ids];
      if (hasSameLikedSongIds(next)) return;
      likedSongIds.value = new Set(next);
      persistLikedSongIds();
    };

    const isLikedPlaylistFresh = (): boolean =>
      hasSameLikedSongIds(likedPlaylistTracks.value.map((track) => track.id));

    const clearContent = (): void => {
      playlists.value = [];
      likedSongIds.value = new Set();
      albums.value = [];
      artists.value = [];
      level.value = undefined;
      subcount.value = EMPTY_SUBCOUNT;
      likedPlaylistAbort?.abort();
      likedPlaylistTracks.value = [];
      likedPlaylistLoading.value = false;
      currentLikedPlaylistId = null;
      cloudAbort?.abort();
      cloudTracks.value = [];
      cloudCount.value = 0;
      cloudSize.value = 0;
      cloudMaxSize.value = 0;
      cloudLoading.value = false;
    };

    const resetAccountState = (): void => {
      profile.value = null;
      lastRefreshAt.value = 0;
      lastRefreshAttemptAt = 0;
      clearContent();
    };

    const invalidateSession = async (): Promise<void> => {
      statusRequestId += 1;
      resetAccountState();
      if (invalidationPromise) return invalidationPromise;
      invalidationPromise = clearNeteaseSession()
        .catch((err) => {
          console.warn("[user] clear expired netease session failed:", err);
        })
        .finally(() => {
          invalidationPromise = null;
        });
      return invalidationPromise;
    };

    const hydrateLikedPlaylistFromCache = async (playlistId: string): Promise<void> => {
      try {
        const cached = await cacheDb.getItem<LikedPlaylistCache>(LIKED_PLAYLIST_CACHE_KEY);
        if (currentLikedPlaylistId !== playlistId) return;
        if (cached && cached.playlistId === playlistId) likedPlaylistTracks.value = cached.tracks;
      } catch {
        console.error("[user] hydrate liked playlist from cache failed");
      }
    };

    const persistLikedPlaylistCache = (playlistId: string, tracks: Track[]): void => {
      const payload: LikedPlaylistCache = {
        playlistId,
        tracks: tracks.map((track) => ({ ...track })),
        cachedAt: Date.now(),
      };
      cacheDb.setItem(LIKED_PLAYLIST_CACHE_KEY, payload).catch(() => {});
    };

    const refreshLikedPlaylist = async (playlistId: string): Promise<void> => {
      likedPlaylistAbort?.abort();
      const controller = new AbortController();
      likedPlaylistAbort = controller;
      if (likedPlaylistTracks.value.length === 0) likedPlaylistLoading.value = true;
      try {
        const accumulated: Track[] = [];
        await fetchPlaylist(playlistId, {
          signal: controller.signal,
          onBatch: (batch) => {
            if (controller.signal.aborted || currentLikedPlaylistId !== playlistId) return;
            accumulated.push(...batch);
            likedPlaylistTracks.value = [...accumulated];
          },
        });
        if (controller.signal.aborted || currentLikedPlaylistId !== playlistId) return;
        likedPlaylistTracks.value = accumulated;
        applyLikedSongIds(accumulated.map((track) => track.id));
        persistLikedPlaylistCache(playlistId, accumulated);
      } catch (err) {
        if (!controller.signal.aborted) {
          console.warn("[user] liked playlist load failed:", err);
        }
      } finally {
        if (!controller.signal.aborted) likedPlaylistLoading.value = false;
      }
    };

    const ensureLikedPlaylist = async (force = false): Promise<void> => {
      const playlistId = likedPlaylistId.value;
      if (!playlistId) return;
      if (currentLikedPlaylistId !== playlistId) {
        currentLikedPlaylistId = playlistId;
        likedPlaylistTracks.value = [];
        await hydrateLikedPlaylistFromCache(playlistId);
        if (currentLikedPlaylistId !== playlistId) return;
        await refreshLikedPlaylist(playlistId);
        return;
      }
      if (force || !isLikedPlaylistFresh()) {
        await refreshLikedPlaylist(playlistId);
      }
    };

    const hydrateCloudFromCache = async (userId: number): Promise<void> => {
      try {
        const cached = await cacheDb.getItem<CloudCache>(CLOUD_CACHE_KEY);
        if (profile.value?.userId !== userId) return;
        if (!cached || cached.userId !== userId || cached.tracks.length === 0) return;
        cloudTracks.value = cached.tracks;
        cloudCount.value = cached.count;
        cloudSize.value = cached.size;
        cloudMaxSize.value = cached.maxSize;
      } catch {
        console.error("[user] hydrate cloud from cache failed");
      }
    };

    const persistCloudCache = (): void => {
      const userId = profile.value?.userId;
      if (!userId) return;
      const payload: CloudCache = {
        userId,
        tracks: cloudTracks.value.map((track) => ({ ...track })),
        count: cloudCount.value,
        size: cloudSize.value,
        maxSize: cloudMaxSize.value,
        cachedAt: Date.now(),
      };
      cacheDb.setItem(CLOUD_CACHE_KEY, payload).catch(() => {});
    };

    const refreshCloud = async (): Promise<void> => {
      cloudAbort?.abort();
      const controller = new AbortController();
      cloudAbort = controller;
      if (cloudTracks.value.length === 0) cloudLoading.value = true;
      try {
        const accumulated: Track[] = [];
        let offset = 0;
        const limit = 500;
        while (true) {
          if (controller.signal.aborted) return;
          const page = await fetchUserCloud(offset, limit);
          if (controller.signal.aborted) return;
          cloudCount.value = page.count;
          cloudSize.value = page.size;
          cloudMaxSize.value = page.maxSize;
          accumulated.push(...page.tracks);
          cloudTracks.value = [...accumulated];
          if (!page.hasMore || page.tracks.length < limit) break;
          offset += page.tracks.length;
        }
        if (!controller.signal.aborted) persistCloudCache();
      } catch (err) {
        console.warn("[user] cloud load failed:", err);
      } finally {
        if (!controller.signal.aborted) cloudLoading.value = false;
      }
    };

    const ensureCloud = async (force = false): Promise<void> => {
      const userId = profile.value?.userId;
      if (!userId) return;
      if (!force && cloudTracks.value.length > 0) return;
      if (cloudTracks.value.length === 0) await hydrateCloudFromCache(userId);
      if (profile.value?.userId !== userId) return;
      await refreshCloud();
    };

    const removeCloudTracks = async (trackIds: string[]): Promise<void> => {
      if (trackIds.length === 0) return;
      await deleteCloudSongs(trackIds);
      const removeSet = new Set(trackIds);
      cloudTracks.value = cloudTracks.value.filter((track) => !removeSet.has(track.id));
      cloudCount.value = Math.max(0, cloudCount.value - trackIds.length);
      persistCloudCache();
    };

    const hydrateContentFromCache = async (userId: number): Promise<void> => {
      try {
        const [cachedIds, cachedPlaylists] = await Promise.all([
          cacheDb.getItem<LikedSongIdsCache>(LIKED_SONG_IDS_CACHE_KEY),
          cacheDb.getItem<PlaylistsCache>(PLAYLISTS_CACHE_KEY),
        ]);
        if (profile.value?.userId !== userId) return;
        if (cachedIds?.userId === userId) {
          likedSongIds.value = new Set(cachedIds.ids);
        }
        if (cachedPlaylists?.userId === userId) {
          playlists.value = cachedPlaylists.playlists;
        }
      } catch {
        console.error("[user] hydrate content from cache failed");
      }
    };

    const fetchAndApplyPlaylists = async (uid: number): Promise<void> => {
      const sub = await fetchSubcount();
      if (profile.value?.userId !== uid) return;
      subcount.value = sub;
      const total = (sub.createdPlaylistCount || 0) + (sub.subPlaylistCount || 0) || 50;
      const list = await fetchUserPlaylists(uid, total);
      if (profile.value?.userId !== uid) return;
      playlists.value = list;
      const payload: PlaylistsCache = {
        userId: uid,
        playlists: list,
        cachedAt: Date.now(),
      };
      cacheDb.setItem(PLAYLISTS_CACHE_KEY, payload).catch(() => {});
    };

    const loadContent = async (uid: number): Promise<void> => {
      if (!uid) return;
      await hydrateContentFromCache(uid);
      if (profile.value?.userId !== uid) return;
      const settled = await Promise.allSettled([
        fetchAndApplyPlaylists(uid),
        fetchLikelist(uid),
        fetchUserAlbums(),
        fetchUserArtists(),
        fetchUserLevel(),
      ]);
      if (profile.value?.userId !== uid) return;
      const [_plRes, likeRes, albumRes, artistRes, levelRes] = settled;
      if (likeRes.status === "fulfilled") {
        applyLikedSongIds(likeRes.value);
      }
      if (albumRes.status === "fulfilled") albums.value = albumRes.value;
      if (artistRes.status === "fulfilled") artists.value = artistRes.value;
      if (levelRes.status === "fulfilled") level.value = levelRes.value;
      for (const result of settled) {
        if (result.status === "rejected") {
          console.warn("[user] content load failed:", result.reason);
        }
      }
      const playlistId = likedPlaylistId.value;
      if (playlistId && currentLikedPlaylistId === playlistId && !isLikedPlaylistFresh()) {
        await refreshLikedPlaylist(playlistId);
      }
    };

    const toggleLike = async (trackId: string): Promise<boolean> => {
      const wasLiked = likedSongIds.value.has(trackId);
      const next = new Set(likedSongIds.value);
      if (wasLiked) next.delete(trackId);
      else next.add(trackId);
      likedSongIds.value = next;
      try {
        await toggleLikeSong(trackId, !wasLiked);
        persistLikedSongIds();
        return true;
      } catch (err) {
        const rollback = new Set(likedSongIds.value);
        if (wasLiked) rollback.add(trackId);
        else rollback.delete(trackId);
        likedSongIds.value = rollback;
        console.warn("[user] toggle like failed:", err);
        return false;
      }
    };

    const refreshPlaylists = async (): Promise<void> => {
      const uid = profile.value?.userId;
      if (!uid) return;
      try {
        await fetchAndApplyPlaylists(uid);
      } catch (err) {
        console.warn("[user] refreshPlaylists failed:", err);
      }
    };

    const createPlaylist = async (name: string, privacy: 0 | 10 = 0): Promise<Playlist> => {
      const created = await apiCreatePlaylist(name, privacy);
      await refreshPlaylists();
      return created;
    };

    const deletePlaylist = async (id: string): Promise<void> => {
      await apiDeletePlaylist(id);
      await refreshPlaylists();
    };

    const updatePlaylist = async (
      id: string,
      data: { name?: string; description?: string },
    ): Promise<void> => {
      const tasks: Promise<void>[] = [];
      if (typeof data.name === "string") tasks.push(updatePlaylistName(id, data.name));
      if (typeof data.description === "string")
        tasks.push(updatePlaylistDesc(id, data.description));
      if (tasks.length === 0) return;
      await Promise.all(tasks);
      await refreshPlaylists();
    };

    const addTracksToPlaylist = async (playlistId: string, trackIds: string[]): Promise<number> => {
      const count = await addToPlaylist(playlistId, trackIds);
      if (count <= 0) return 0;
      if (playlistId === likedPlaylistId.value) {
        const next = new Set(likedSongIds.value);
        for (const trackId of trackIds) next.add(trackId);
        likedSongIds.value = next;
        persistLikedSongIds();
      }
      await refreshPlaylists();
      return count;
    };

    const removeTracksFromPlaylist = async (
      playlistId: string,
      trackIds: string[],
    ): Promise<void> => {
      await removeFromPlaylist(playlistId, trackIds);
      if (playlistId === likedPlaylistId.value) {
        const removeSet = new Set(trackIds);
        const next = new Set(likedSongIds.value);
        for (const trackId of trackIds) next.delete(trackId);
        likedSongIds.value = next;
        persistLikedSongIds();
        likedPlaylistTracks.value = likedPlaylistTracks.value.filter(
          (track) => !removeSet.has(track.id),
        );
      }
      await refreshPlaylists();
    };

    const requireNeteaseLogin = (): boolean => {
      if (isLoggedIn.value) return true;
      toast.error(i18n.global.t("errors.SUBSCRIBE_LOGIN_REQUIRED"));
      return false;
    };

    const reportSubscribeFailure = (error: unknown): void => {
      const raw = error instanceof Error ? error.message : String(error);
      if (/405|操作过于频繁|302|系统错误|too frequent/i.test(raw)) {
        toast.error(i18n.global.t("errors.SUBSCRIBE_REJECTED"));
        return;
      }
      toast.error(raw || i18n.global.t("errors.UNKNOWN"));
    };

    const togglePlaylistSubscribe = async (
      playlistId: string,
      subscribe: boolean,
    ): Promise<void> => {
      if (!requireNeteaseLogin()) return;
      try {
        await subscribePlaylist(playlistId, subscribe);
      } catch (error) {
        reportSubscribeFailure(error);
        return;
      }
      await refreshPlaylists();
    };

    const toggleAlbumSubscribe = async (albumId: string, subscribe: boolean): Promise<void> => {
      if (!requireNeteaseLogin()) return;
      try {
        await subscribeAlbum(albumId, subscribe);
      } catch (error) {
        reportSubscribeFailure(error);
        return;
      }
      albums.value = await fetchUserAlbums();
    };

    const toggleArtistSubscribe = async (artistId: string, subscribe: boolean): Promise<void> => {
      if (!requireNeteaseLogin()) return;
      try {
        await subscribeArtist(artistId, subscribe);
      } catch (error) {
        reportSubscribeFailure(error);
        return;
      }
      artists.value = await fetchUserArtists();
    };

    const syncContent = (uid: number | undefined): void => {
      if (uid) void loadContent(uid);
      else clearContent();
    };

    const refresh = async (): Promise<void> => {
      lastRefreshAttemptAt = Date.now();
      try {
        const renewed = await refreshLoginApi();
        if (renewed) lastRefreshAt.value = Date.now();
      } catch (err) {
        console.warn("[user] refresh netease session failed:", err);
      }
    };

    const fetchStatus = async (): Promise<boolean> => {
      const requestId = ++statusRequestId;
      try {
        const latest = await fetchLoginStatus();
        if (requestId !== statusRequestId) return profile.value !== null;
        if (latest) {
          const previousUserId = profile.value?.userId;
          profile.value = latest;
          if (previousUserId && previousUserId !== latest.userId) clearContent();
          syncContent(latest.userId);
          const lastRefresh = Math.max(lastRefreshAt.value, lastRefreshAttemptAt);
          if (Date.now() - lastRefresh > REFRESH_INTERVAL_MS) void refresh();
          return true;
        }
        await invalidateSession();
        return false;
      } catch (err) {
        if (requestId !== statusRequestId) return profile.value !== null;
        if (
          err instanceof NeteaseApiError &&
          isExplicitNeteaseAuthFailure({
            status: err.status,
            body: err.body,
            message: err.message,
          })
        ) {
          await invalidateSession();
          return false;
        }
        return profile.value !== null;
      }
    };

    onNeteaseAuthFailure(() => {
      void fetchStatus();
    });

    const logout = async (): Promise<void> => {
      try {
        await logoutNetease();
      } catch {
        console.error("[user] logout failed");
      }
      await invalidateSession();
    };

    return {
      profile,
      lastRefreshAt,
      isLoggedIn,
      fetchStatus,
      invalidateSession,
      logout,

      playlists,
      likedSongIds,
      albums,
      artists,
      level,
      subcount,
      likedPlaylistId,
      likedPlaylistTracks,
      likedPlaylistLoading,
      createdPlaylists,
      subscribedPlaylists,
      isLiked,
      loadContent,
      toggleLike,
      ensureLikedPlaylist,
      clearContent,

      cloudTracks,
      cloudCount,
      cloudSize,
      cloudMaxSize,
      cloudLoading,
      ensureCloud,
      refreshCloud,
      removeCloudTracks,

      createPlaylist,
      deletePlaylist,
      updatePlaylist,
      addTracksToPlaylist,
      removeTracksFromPlaylist,
      togglePlaylistSubscribe,
      toggleAlbumSubscribe,
      toggleArtistSubscribe,
    };
  },
  {
    persist: {
      storage: localStorage,
      pick: ["profile", "lastRefreshAt", "level"],
    },
  },
);
