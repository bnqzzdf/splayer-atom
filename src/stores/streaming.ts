import type { Album, Artist, Playlist, Track } from "@shared/types/player";
import type {
  StreamingConnectionStatus,
  StreamingErrorCode,
  StreamingPingResult,
  StreamingSearchResult,
  StreamingServerConfig,
  StreamingServerInput,
} from "@shared/types/streaming";
import { streamingClient } from "@/core/streamingClient";
import { removeServerTracks } from "@/stores/queue";

export const useStreamingStore = defineStore("streaming", () => {
  const servers = ref<StreamingServerConfig[]>([]);
  const activeServerId = ref<string | null>(null);
  const connectionStatus = ref<StreamingConnectionStatus>({ connected: false });
  const loading = ref(false);

  const songs = shallowRef<Track[]>([]);
  const albums = shallowRef<Album[]>([]);
  const artists = shallowRef<Artist[]>([]);
  const playlists = shallowRef<Playlist[]>([]);
  let initialized = false;
  let initPromise: Promise<void> | null = null;
  let snapshotFetchSeq = 0;
  let syncSeq = 0;
  let activeSwitchSeq = 0;
  let refreshInFlight: { serverId: string; promise: Promise<void> } | null = null;
  const unsubscribers: Array<() => void> = [];

  const activeServer = computed<StreamingServerConfig | null>(
    () => servers.value.find((s) => s.id === activeServerId.value) ?? null,
  );
  const hasServer = computed(() => servers.value.length > 0);
  const isConnected = computed(() => connectionStatus.value.connected);

  const applyConfig = (snapshot: {
    servers: StreamingServerConfig[];
    activeServerId: string | null;
    connectionStatus: StreamingConnectionStatus;
  }): void => {
    servers.value = snapshot.servers;
    activeServerId.value = snapshot.activeServerId;
    connectionStatus.value = snapshot.connectionStatus;
  };

  const clearMemoryLists = (): void => {
    snapshotFetchSeq += 1;
    syncSeq += 1;
    refreshInFlight = null;
    loading.value = false;
    songs.value = [];
    albums.value = [];
    artists.value = [];
    playlists.value = [];
  };

  const addServer = async (input: StreamingServerInput): Promise<StreamingServerConfig> => {
    const server = await streamingClient.addServer(toRaw(input));
    servers.value = [...servers.value, server];
    return server;
  };

  const updateServer = async (
    id: string,
    input: StreamingServerInput,
  ): Promise<StreamingServerConfig> => {
    const updated = await streamingClient.updateServer(id, toRaw(input));
    const idx = servers.value.findIndex((server) => server.id === id);
    if (idx < 0) return updated;
    const list = [...servers.value];
    list[idx] = updated;
    servers.value = list;
    return updated;
  };

  const removeServer = async (id: string): Promise<void> => {
    await streamingClient.removeServer(id);
    removeServerTracks(id);
    servers.value = servers.value.filter((s) => s.id !== id);
    if (activeServerId.value === id) {
      activeServerId.value = null;
      connectionStatus.value = { connected: false };
      clearMemoryLists();
    }
  };

  const testConnection = async (
    input: StreamingServerInput,
    serverId?: string,
  ): Promise<StreamingPingResult> => {
    return streamingClient.testConnection(toRaw(input), serverId);
  };

  type ConnectResult = { ok: true } | { ok: false; error: string; code: StreamingErrorCode };

  const runConnect = async (id: string, isActive: () => boolean): Promise<ConnectResult> => {
    const cfg = servers.value.find((s) => s.id === id);
    if (!cfg) return { ok: false, error: "找不到服务器配置", code: "unknown" };
    const writeStatus = (next: typeof connectionStatus.value): void => {
      if (isActive()) connectionStatus.value = next;
    };
    try {
      const result = await streamingClient.connect(id);
      if (result.ok) {
        const index = servers.value.findIndex((server) => server.id === id);
        if (index >= 0) {
          const list = [...servers.value];
          list[index] = result.server;
          servers.value = list;
        }
        writeStatus({ connected: true });
        return { ok: true };
      }
      writeStatus({ connected: false, error: result.error, errorCode: result.code });
      return result;
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      const code = "unknown" as const;
      writeStatus({ connected: false, error, errorCode: code });
      return { ok: false, error, code };
    }
  };

  const connectToServer = async (id: string): Promise<boolean> => {
    const r = await runConnect(id, () => id === activeServerId.value);
    return r.ok;
  };

  const setActiveServer = async (id: string | null): Promise<void> => {
    const previousId = activeServerId.value;
    if (id !== previousId) {
      const seq = ++activeSwitchSeq;
      clearMemoryLists();
      const snapshot = await streamingClient.setActiveServer(id);
      if (seq !== activeSwitchSeq) return;
      applyConfig(snapshot);
      if (id && connectionStatus.value.connected) void refreshLibrary();
      return;
    }
    if (!id || connectionStatus.value.connected) return;
    await connectToServer(id);
  };

  const disconnect = (): void => {
    const id = activeServerId.value;
    if (id) void streamingClient.disconnect(id).catch(() => {});
    connectionStatus.value = { connected: false };
  };

  const loadLibrarySnapshot = async (serverId: string): Promise<void> => {
    const seq = ++snapshotFetchSeq;
    try {
      const snapshot = await streamingClient.getSnapshot(serverId);
      if (seq !== snapshotFetchSeq || activeServerId.value !== serverId) return;
      songs.value = snapshot.songs;
      albums.value = snapshot.albums;
      artists.value = snapshot.artists;
      playlists.value = snapshot.playlists;
    } catch (err) {
      console.error("[streaming] loadLibrarySnapshot failed:", err);
    }
  };

  const refreshLibrary = async (force = false): Promise<void> => {
    const serverId = activeServerId.value;
    if (!serverId) return;
    if (!force && refreshInFlight?.serverId === serverId) {
      return refreshInFlight.promise;
    }
    const seq = ++syncSeq;
    loading.value = true;
    const task = (async () => {
      try {
        await loadLibrarySnapshot(serverId);
        const started = await streamingClient.sync(serverId, force);
        if (!started && seq === syncSeq && activeServerId.value === serverId) loading.value = false;
      } catch (err) {
        if (seq === syncSeq && activeServerId.value === serverId) loading.value = false;
        console.error("[streaming] refreshLibrary failed:", err);
      } finally {
        if (seq === syncSeq) refreshInFlight = null;
      }
    })();
    refreshInFlight = { serverId, promise: task };
    return task;
  };

  const fetchAlbumSongs = (albumId: string): Promise<Track[]> =>
    activeServerId.value
      ? streamingClient.getAlbumSongs(activeServerId.value, albumId)
      : Promise.reject(new Error("没有激活的流媒体服务器"));

  const fetchPlaylistSongs = (playlistId: string): Promise<Track[]> =>
    activeServerId.value
      ? streamingClient.getPlaylistSongs(activeServerId.value, playlistId)
      : Promise.reject(new Error("没有激活的流媒体服务器"));

  const fetchArtistAlbums = (artistId: string): Promise<Album[]> =>
    activeServerId.value
      ? streamingClient.getArtistAlbums(activeServerId.value, artistId)
      : Promise.reject(new Error("没有激活的流媒体服务器"));

  const fetchArtistSongs = (artistId: string): Promise<Track[]> =>
    activeServerId.value
      ? streamingClient.getArtistSongs(activeServerId.value, artistId)
      : Promise.reject(new Error("没有激活的流媒体服务器"));

  const search = (query: string): Promise<StreamingSearchResult> =>
    activeServerId.value
      ? streamingClient.search(activeServerId.value, query)
      : Promise.reject(new Error("没有激活的流媒体服务器"));

  const init = async (): Promise<void> => {
    if (initialized) return;
    if (initPromise) return initPromise;
    initPromise = (async () => {
      try {
        if (unsubscribers.length === 0) {
          unsubscribers.push(
            streamingClient.onLibraryUpdated(async (serverId) => {
              if (serverId !== activeServerId.value) return;
              await loadLibrarySnapshot(serverId);
              if (serverId === activeServerId.value) loading.value = false;
            }),
            streamingClient.onConfigUpdated((snapshot) => {
              const changedActive = snapshot.activeServerId !== activeServerId.value;
              if (changedActive) clearMemoryLists();
              applyConfig(snapshot);
              if (
                changedActive &&
                snapshot.activeServerId &&
                snapshot.connectionStatus.connected
              ) {
                void refreshLibrary();
              }
            }),
          );
        }
        const result = await streamingClient.loadServers();
        applyConfig(result);
        if (activeServerId.value && !servers.value.find((s) => s.id === activeServerId.value)) {
          activeServerId.value = null;
        }
        initialized = true;
      } finally {
        initPromise = null;
      }
    })();
    return initPromise;
  };

  onScopeDispose(() => {
    for (const off of unsubscribers) off();
    unsubscribers.length = 0;
    initialized = false;
  });

  return {
    servers,
    activeServerId,
    activeServer,
    connectionStatus,
    loading,
    hasServer,
    isConnected,
    songs,
    albums,
    artists,
    playlists,
    init,
    addServer,
    updateServer,
    removeServer,
    setActiveServer,
    connectToServer,
    disconnect,
    testConnection,
    refreshLibrary,
    fetchAlbumSongs,
    fetchPlaylistSongs,
    fetchArtistAlbums,
    fetchArtistSongs,
    search,
  };
});
