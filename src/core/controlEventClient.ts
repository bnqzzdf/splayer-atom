import type { CoreControlEvent, CorePlayerProjectionEvent } from "@shared/types/coreEvents";
import type { PlaybackSessionSnapshot, PlayerStatus } from "@shared/types/player";
import { controlAssetUrl, mapTrack } from "./controlAssets";
import { ensureCoreProtocolCompatible, refreshCoreInfo, request } from "./controlClient";

export interface ControlEvent {
  type: string;
  data?: unknown;
}

type CoreEventType = CoreControlEvent["type"];
type CoreEventOf<T extends CoreEventType> = Extract<CoreControlEvent, { type: T }>;

const listeners = new Set<(event: ControlEvent) => void>();
let disconnectTransport: (() => void) | null = null;

const emit = (event: ControlEvent): void => {
  for (const listener of listeners) listener(event);
};

const mapSession = (session: PlaybackSessionSnapshot): PlaybackSessionSnapshot => ({
  ...session,
  queue: session.queue.map((item) => ({ ...item, track: mapTrack(item.track) })),
  originalQueue:
    session.originalQueue?.map((item) => ({ ...item, track: mapTrack(item.track) })) ?? null,
  current: session.current ? mapTrack(session.current) : null,
});

export const isCorePlayerProjectionEvent = (
  event: ControlEvent,
): event is CorePlayerProjectionEvent =>
  event.data !== undefined &&
  (event.type === "status" ||
    event.type === "trackLoaded" ||
    event.type === "position" ||
    event.type === "error" ||
    event.type === "deviceChanged" ||
    event.type === "session");

export const isCoreControlEvent = (event: ControlEvent): event is CoreControlEvent =>
  isCorePlayerProjectionEvent(event) ||
  (event.data !== undefined &&
    (event.type === "providerSessions" ||
      event.type === "libraryScanProgress" ||
      event.type === "libraryChanged" ||
      event.type === "libraryLikesChanged" ||
      event.type === "libraryRootsChanged" ||
      event.type === "folderPinsChanged" ||
      event.type === "downloadState" ||
      event.type === "downloadProgress" ||
      event.type === "streamingConfigUpdated" ||
      event.type === "streamingLibraryUpdated" ||
      event.type === "lyricOffset" ||
      event.type === "preferencesChanged" ||
      event.type === "pluginStatus"));

const projectCoreEvent = (event: CoreControlEvent): CoreControlEvent => {
  if (event.type === "downloadState") {
    return { ...event, data: { ...event.data, track: mapTrack(event.data.track) } };
  }
  if (event.type === "session") {
    return { ...event, data: mapSession(event.data) };
  }
  if (event.type === "trackLoaded") {
    return {
      ...event,
      data: {
        ...event.data,
        track: mapTrack(event.data.track),
        mediaInfo: event.data.mediaInfo
          ? { ...event.data.mediaInfo, cover: controlAssetUrl(event.data.mediaInfo.cover) }
          : undefined,
      },
    };
  }
  return event;
};

const host = window.location.hostname || "127.0.0.1";
const dev = import.meta.env.DEV;
const wsOrigin = dev
  ? `${window.location.protocol === "https:" ? "wss:" : "ws:"}//${host}:14558`
  : `${window.location.protocol === "https:" ? "wss:" : "ws:"}//${window.location.host}`;

const connectWeb = (): (() => void) => {
  let disposed = false;
  let ws: WebSocket | null = null;
  let reconnectTimer: number | null = null;
  let statusTimer: number | null = null;
  let hasConnectedOnce = false;
  let lastKnownLibraryVersion: string | null = null;

  const syncSnapshots = async (): Promise<void> => {
    try {
      const [session, status] = await Promise.all([
        request<PlaybackSessionSnapshot>("/session"),
        request<PlayerStatus>("/status"),
      ]);
      if (disposed || ws?.readyState !== WebSocket.OPEN) return;
      emit(projectCoreEvent({ type: "session", data: session }));
      emit({ type: "status", data: status });
      emit({ type: "deviceChanged", data: { defaultDevice: null } });
    } catch {
    }
  };

  const syncStatus = async (): Promise<void> => {
    if (disposed || document.visibilityState !== "visible" || ws?.readyState !== WebSocket.OPEN)
      return;
    try {
      const status = await request<PlayerStatus>("/status");
      if (disposed || ws?.readyState !== WebSocket.OPEN) return;
      emit({ type: "status", data: status });
    } catch {
    }
  };

  const stopStatusPolling = (): void => {
    if (statusTimer !== null) window.clearInterval(statusTimer);
    statusTimer = null;
  };

  const startStatusPolling = (): void => {
    stopStatusPolling();
    statusTimer = window.setInterval(() => void syncStatus(), 500);
  };

  const handleVisibility = (): void => {
    if (document.visibilityState === "visible") void syncStatus();
  };

  const scheduleReconnect = (): void => {
    if (disposed || reconnectTimer !== null) return;
    reconnectTimer = window.setTimeout(() => {
      reconnectTimer = null;
      void connect();
    }, 1000);
  };

  const checkReconnectLibraryVersion = (): void => {
    void refreshCoreInfo()
      .then((info) => {
        if (disposed) return;
        const nextVer = info.libraryVersion ?? null;
        if (nextVer && lastKnownLibraryVersion && nextVer !== lastKnownLibraryVersion) {
          lastKnownLibraryVersion = nextVer;
          emit({ type: "libraryChanged", data: { revision: 0, libraryVersion: nextVer } });
        } else if (nextVer && !lastKnownLibraryVersion) {
          lastKnownLibraryVersion = nextVer;
        }
      })
      .catch(() => {});
  };

  const connect = async (): Promise<void> => {
    if (disposed) return;
    try {
      const info = await ensureCoreProtocolCompatible();
      if (lastKnownLibraryVersion === null && info.libraryVersion) {
        lastKnownLibraryVersion = info.libraryVersion;
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      emit({ type: "coreCompatibilityError", data: { error: message } });
      if (!message.startsWith("CORE_PROTOCOL_UNSUPPORTED:")) scheduleReconnect();
      return;
    }
    if (disposed) return;
    ws = new WebSocket(`${wsOrigin}/ws`);
    ws.onopen = () => {
      void syncSnapshots();
      startStatusPolling();
      if (hasConnectedOnce) checkReconnectLibraryVersion();
      hasConnectedOnce = true;
    };
    ws.onmessage = (message) => {
      try {
        const payload = JSON.parse(String(message.data)) as {
          kind?: string;
          type?: string;
          data?: unknown;
        };
        if (payload.kind !== "event" || !payload.type) return;
        const event = { type: payload.type, data: payload.data } as ControlEvent;
        if (isCoreControlEvent(event)) {
          if (
            event.type === "libraryChanged" &&
            typeof event.data.libraryVersion === "string" &&
            event.data.libraryVersion
          ) {
            lastKnownLibraryVersion = event.data.libraryVersion;
          }
          emit(projectCoreEvent(event));
          return;
        }
        emit(event);
      } catch {
      }
    };
    ws.onclose = () => {
      stopStatusPolling();
      scheduleReconnect();
    };
  };

  document.addEventListener("visibilitychange", handleVisibility);
  void connect();
  return () => {
    disposed = true;
    document.removeEventListener("visibilitychange", handleVisibility);
    stopStatusPolling();
    if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
    reconnectTimer = null;
    ws?.close();
    ws = null;
  };
};

const ensureTransport = (): void => {
  if (disconnectTransport) return;
  disconnectTransport = connectWeb();
};

export const subscribeControlEvent = (listener: (event: ControlEvent) => void): (() => void) => {
  listeners.add(listener);
  ensureTransport();
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      disconnectTransport?.();
      disconnectTransport = null;
    }
  };
};

export const subscribeCoreControlEvent = <T extends CoreEventType>(
  type: T,
  callback: (data: CoreEventOf<T>["data"]) => void,
): (() => void) =>
  subscribeControlEvent((event) => {
    if (event.type === type && event.data !== undefined) {
      callback(event.data as CoreEventOf<T>["data"]);
    }
  });

export const subscribeCorePlayerProjection = (
  callback: (event: CorePlayerProjectionEvent) => void,
): (() => void) =>
  subscribeControlEvent((event) => {
    if (isCorePlayerProjectionEvent(event)) callback(event);
  });
