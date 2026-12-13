import type {
  IpcResponse,
  PlaybackAutoCloseWaitMode,
  PlaybackContext,
  PlaybackSessionSnapshot,
  PlayerApi,
  Track,
} from "@shared/types/player";
import { coreResult } from "./controlClient";

export interface PlayWorkPayload {
  tracks: Track[];
  workId?: string;
  workTitle?: string;
  startIndex?: number;
  action: "replace" | "play-next" | "append";
  autoPlay?: boolean;
  context?: PlaybackContext;
}

type SessionApi = Omit<
  Pick<
    PlayerApi,
    | "getSession"
    | "reloadSessionCurrent"
    | "migrateLegacySessionQueue"
    | "replaceSessionQueue"
    | "appendSessionQueue"
    | "insertSessionQueue"
    | "removeSessionQueueIndex"
    | "selectSessionIndex"
    | "nextSession"
    | "prevSession"
    | "updateSessionQueueItem"
    | "moveSessionQueue"
    | "removeSessionServerTracks"
    | "updateSessionQueueTracks"
    | "clearSessionQueue"
    | "setSessionRepeat"
    | "setSessionShuffle"
    | "startPersonalFm"
    | "dislikePersonalFm"
    | "setSessionAutoClose"
    | "cancelSessionAutoClose"
  >,
  "setSessionAutoClose"
> & {
  setSessionAutoClose: (
    durationMin: number,
    waitSongEnd: boolean,
    waitMode?: PlaybackAutoCloseWaitMode,
  ) => Promise<IpcResponse<PlaybackSessionSnapshot>>;
  playWork: (payload: PlayWorkPayload) => Promise<IpcResponse<PlaybackSessionSnapshot>>;
  nextWork: () => Promise<IpcResponse<PlaybackSessionSnapshot>>;
  prevWork: () => Promise<IpcResponse<PlaybackSessionSnapshot>>;
  moveQueueGroup: (
    groupId: string,
    toIndex: number,
  ) => Promise<IpcResponse<PlaybackSessionSnapshot>>;
  removeQueueGroup: (groupId: string) => Promise<IpcResponse<PlaybackSessionSnapshot>>;
};

const json = (body: unknown): RequestInit => ({ method: "POST", body: JSON.stringify(body) });
const patch = (body: unknown): RequestInit => ({ method: "PATCH", body: JSON.stringify(body) });

const mapReloadResult = async (
  result: Promise<IpcResponse<{ reloaded: boolean }>>,
): Promise<IpcResponse<boolean>> => {
  const resolved = await result;
  if (!resolved.success) return { success: false, error: resolved.error };
  if (!resolved.data) return { success: false, error: "CORE_RESPONSE_MISSING_DATA" };
  return { success: true, data: resolved.data.reloaded };
};

export const sessionClient: SessionApi = {
  getSession: () => coreResult<PlaybackSessionSnapshot>("/session"),
  reloadSessionCurrent: (forcePlay) =>
    mapReloadResult(coreResult<{ reloaded: boolean }>("/session/reload", json({ forcePlay }))),
  migrateLegacySessionQueue: (items, originalItems, index, repeat, shuffle) =>
    coreResult<PlaybackSessionSnapshot>(
      "/session/migrate-legacy",
      json({ items, originalItems, index, repeat, shuffle }),
    ),
  replaceSessionQueue: (items, startIndex = 0, autoPlay = true, loadCurrent = true) =>
    coreResult<PlaybackSessionSnapshot>(
      "/session/queue",
      json({ items, startIndex, autoPlay, loadCurrent }),
    ),
  appendSessionQueue: (items) =>
    coreResult<PlaybackSessionSnapshot>("/session/queue/append", json({ items })),
  insertSessionQueue: (items, index) =>
    coreResult<PlaybackSessionSnapshot>("/session/queue/insert", json({ items, index })),
  removeSessionQueueIndex: (index, loadCurrent = true) =>
    coreResult<PlaybackSessionSnapshot>(
      `/session/queue/${index}?loadCurrent=${loadCurrent ? "1" : "0"}`,
      { method: "DELETE" },
    ),
  selectSessionIndex: (index, loadCurrent = true, autoPlay = true) =>
    coreResult<PlaybackSessionSnapshot>(
      "/session/queue/select",
      json({ index, loadCurrent, autoPlay }),
    ),
  nextSession: (loadCurrent = true) =>
    coreResult<PlaybackSessionSnapshot>("/session/next", json({ loadCurrent })),
  prevSession: (loadCurrent = true) =>
    coreResult<PlaybackSessionSnapshot>("/session/prev", json({ loadCurrent })),
  updateSessionQueueItem: (index, item) =>
    coreResult<PlaybackSessionSnapshot>(`/session/queue/${index}`, patch({ item })),
  moveSessionQueue: (fromIndex, toIndex) =>
    coreResult<PlaybackSessionSnapshot>("/session/queue/move", json({ fromIndex, toIndex })),
  removeSessionServerTracks: (serverId) =>
    coreResult<PlaybackSessionSnapshot>(`/session/server/${encodeURIComponent(serverId)}`, {
      method: "DELETE",
    }),
  updateSessionQueueTracks: (tracks) =>
    coreResult<PlaybackSessionSnapshot>("/session/queue/tracks", patch({ tracks })),
  clearSessionQueue: (stop = false) =>
    coreResult<PlaybackSessionSnapshot>("/session/queue/clear", json({ stop })),
  setSessionRepeat: (mode) =>
    coreResult<PlaybackSessionSnapshot>("/session/repeat", json({ mode })),
  setSessionShuffle: (mode) =>
    coreResult<PlaybackSessionSnapshot>("/session/shuffle", json({ mode })),
  startPersonalFm: (options, autoPlay = true) =>
    coreResult<PlaybackSessionSnapshot>("/session/personal-fm", json({ options, autoPlay })),
  dislikePersonalFm: (playedSec) =>
    coreResult<PlaybackSessionSnapshot>("/session/personal-fm/dislike", json({ playedSec })),
  setSessionAutoClose: (durationMin, waitSongEnd, waitMode) =>
    coreResult<PlaybackSessionSnapshot>(
      "/session/auto-close",
      json({ durationMin, waitSongEnd, ...(waitMode ? { waitMode } : {}) }),
    ),
  cancelSessionAutoClose: () =>
    coreResult<PlaybackSessionSnapshot>("/session/auto-close", { method: "DELETE" }),
  playWork: (payload) => coreResult<PlaybackSessionSnapshot>("/session/play-work", json(payload)),
  nextWork: () => coreResult<PlaybackSessionSnapshot>("/session/next-work", json({})),
  prevWork: () => coreResult<PlaybackSessionSnapshot>("/session/prev-work", json({})),
  moveQueueGroup: (groupId, toIndex) =>
    coreResult<PlaybackSessionSnapshot>("/session/queue/move-group", json({ groupId, toIndex })),
  removeQueueGroup: (groupId) =>
    coreResult<PlaybackSessionSnapshot>(
      `/session/queue/group/${encodeURIComponent(groupId)}`,
      { method: "DELETE" },
    ),
};
