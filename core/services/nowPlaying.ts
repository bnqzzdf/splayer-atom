import type {
  PlaybackQueueItem,
  PlaybackSessionSnapshot,
  PlayerState,
  Track,
  TrackDetail,
} from "@shared/types/player";
import type { LyricData } from "@shared/types/lyrics";
import { lyricOffsetSourceKey } from "@shared/types/lyrics";
import type { AlbumMaterialItem, TrackClassicalMeta } from "@shared/types/library";
import type {
  NowPlayingLyricOffsetSync,
  NowPlayingSnapshot,
  NowPlayingWorkContext,
  NowPlayingWorkMovement,
} from "@shared/types/nowPlaying";
import {
  getAlbumMaterials,
  getTrackClassicalMeta,
  getWorkNavigationInfo,
  isDbOpen,
  type WorkNavigationInfo,
} from "@main/database";
import { store } from "@main/store";
import { publishCoreControlEvent } from "@main/services/coreControlEvents";
import { extractCatalogToken } from "@main/utils/classicalGrouping";

export interface QueueWorkBlock {
  start: number;
  end: number;
  key: string | null;
  items: PlaybackQueueItem[];
}

export const queueItemWorkBlockKey = (item: PlaybackQueueItem): string | null => {
  const groupId = item.groupId?.trim();
  if (groupId) return `group:${groupId}`;
  const workId = (item.workId ?? item.track.workId)?.trim();
  if (!workId) return null;
  const albumKey = (item.track.album?.id ?? item.track.album?.name ?? "").trim().toLowerCase();
  const disc = item.track.disc ?? 1;
  return `work:${albumKey}:${disc}:${workId}`;
};

export const partitionQueueWorkBlocks = (items: readonly PlaybackQueueItem[]): QueueWorkBlock[] => {
  const blocks: QueueWorkBlock[] = [];
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const key = queueItemWorkBlockKey(item);
    const prev = blocks[blocks.length - 1];
    if (prev && key !== null && prev.key === key) {
      prev.end = i;
      prev.items.push(item);
    } else {
      blocks.push({ start: i, end: i, key, items: [item] });
    }
  }
  return blocks;
};

export const findQueueWorkBlockRange = (
  items: readonly PlaybackQueueItem[],
  targetIndex: number,
): QueueWorkBlock | null => {
  if (targetIndex < 0 || targetIndex >= items.length) return null;
  const blocks = partitionQueueWorkBlocks(items);
  return blocks.find((block) => block.start <= targetIndex && targetIndex <= block.end) ?? null;
};

let currentTrack: Track | null = null;
let currentDetail: TrackDetail | null = null;
let lastPosition = 0;
let lastPositionAt = 0;
let playing = false;
let playState: PlayerState = "idle";
let playSpeed = 1.0;

const emitLyricOffsetChange = (data: NowPlayingLyricOffsetSync): void => {
  publishCoreControlEvent({ type: "lyricOffset", data });
};

const offsetKey = (trackId: string, source: LyricData): string => {
  const sourceKey = lyricOffsetSourceKey(source);
  return sourceKey ? `${trackId}|${sourceKey}` : trackId;
};

const readOffset = (trackId: string | null | undefined, source: LyricData): number => {
  if (!trackId) return 0;
  return store.get("player.lyricOffsets")?.[offsetKey(trackId, source)] ?? 0;
};

export const update = (track: Track | null, detail: TrackDetail | null = null): void => {
  const trackChanged = (currentTrack?.id ?? null) !== (track?.id ?? null);
  currentTrack = track;
  currentDetail = detail;
  if (trackChanged) {
    lastPosition = 0;
    lastPositionAt = Date.now();
  }
};

export const onPosition = (positionMs: number, isPlaying: boolean): void => {
  lastPosition = positionMs;
  lastPositionAt = Date.now();
  playing = isPlaying;
  if (isPlaying) playState = "playing";
};

export const onPlayStateChange = (state: PlayerState): void => {
  playState = state;
  playing = state === "playing";
};

export const onSpeedChange = (speed: number): void => {
  playSpeed = Number.isFinite(speed) ? speed : 1.0;
};

const LYRIC_OFFSET_LIMIT_MS = 60_000;

export const setLyricOffset = (trackId: string, source: LyricData, offsetMs: number): void => {
  if (!trackId) return;
  const normalized = Number.isFinite(offsetMs) ? Math.trunc(offsetMs) : 0;
  const value = Math.max(-LYRIC_OFFSET_LIMIT_MS, Math.min(LYRIC_OFFSET_LIMIT_MS, normalized));
  const key = offsetKey(trackId, source);
  const map = { ...(store.get("player.lyricOffsets") ?? {}) };
  if (value === 0) delete map[key];
  else map[key] = value;
  store.set("player.lyricOffsets", map);
  emitLyricOffsetChange({ trackId, source, offsetMs: value });
};

export const getLyricOffset = (trackId: string, source: LyricData): number =>
  readOffset(trackId, source);

const splitCreditNames = (value: string | undefined): string[] =>
  value
    ? value
        .split(/\s*[;/]\s*/)
        .map((part) => part.trim())
        .filter(Boolean)
    : [];

const uniqueNames = (names: readonly string[]): string[] => {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of names) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const key = trimmed.toLocaleLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(trimmed);
  }
  return result;
};

export interface BuildNowPlayingWorkContextInput {
  track: Track | null;
  queue: readonly PlaybackQueueItem[];
  index: number;
  classicalMeta?: TrackClassicalMeta | null;
  albumMaterials?: AlbumMaterialItem[];
  workInfo?: WorkNavigationInfo | null;
}

export const buildNowPlayingWorkContext = (
  input: BuildNowPlayingWorkContextInput,
): NowPlayingWorkContext | null => {
  const track = input.track;
  if (!track) return null;

  const currentQueueIndex =
    input.index >= 0 &&
    input.index < input.queue.length &&
    input.queue[input.index]?.track.id === track.id
      ? input.index
      : input.queue.findIndex((item) => item.track.id === track.id);

  const activeItem = currentQueueIndex >= 0 ? input.queue[currentQueueIndex] : undefined;
  const block =
    currentQueueIndex >= 0 ? findQueueWorkBlockRange(input.queue, currentQueueIndex) : null;
  const meta = input.classicalMeta ?? null;

  let movements: NowPlayingWorkMovement[];
  let movementIndex: number;
  let movementTotal: number;

  if (block && (block.key !== null || block.items.length > 1)) {
    movements = block.items.map((item, offset) => ({
      trackId: item.track.id,
      queueIndex: block.start + offset,
      title: item.track.title,
      ...(item.track.movementTitle ? { movementTitle: item.track.movementTitle } : {}),
      ...(item.track.movementNumber != null ? { movementNumber: item.track.movementNumber } : {}),
      duration: item.track.duration,
    }));
    movementIndex = currentQueueIndex - block.start + 1;
    movementTotal = Math.max(
      movements.length,
      track.movementTotal ?? meta?.movementTotal ?? movements.length,
    );
  } else if (currentQueueIndex >= 0) {
    movements = [
      {
        trackId: track.id,
        queueIndex: currentQueueIndex,
        title: track.title,
        ...(track.movementTitle ? { movementTitle: track.movementTitle } : {}),
        ...(track.movementNumber != null ? { movementNumber: track.movementNumber } : {}),
        duration: track.duration,
      },
    ];
    movementIndex = track.movementNumber ?? meta?.movementNumber ?? 1;
    movementTotal = Math.max(movementIndex, track.movementTotal ?? meta?.movementTotal ?? 1);
  } else {
    movements = [];
    movementIndex = track.movementNumber ?? meta?.movementNumber ?? 1;
    movementTotal = Math.max(movementIndex, track.movementTotal ?? meta?.movementTotal ?? 1);
  }

  const workInfo = input.workInfo;
  const workId = activeItem?.workId ?? track.workId ?? meta?.workId;
  const workTitle =
    activeItem?.groupTitle ?? track.workTitle ?? meta?.workTitle ?? meta?.grouping ?? workInfo?.title;
  const composers = uniqueNames([...(meta?.composers ?? []), ...splitCreditNames(track.composer)]);
  const composer =
    track.composer?.trim() || (composers.length > 0 ? composers.join(" / ") : undefined);

  const conductors = uniqueNames([
    ...(meta?.conductors ?? []),
    ...splitCreditNames(track.conductor),
  ]);
  const ensembles = uniqueNames([...(meta?.ensembles ?? []), ...splitCreditNames(track.ensemble)]);

  const excludedSoloists = new Set(
    [...composers, ...conductors, ...ensembles].map((name) => name.toLocaleLowerCase()),
  );
  const rawPerformerCandidates =
    meta && meta.performers.length > 0
      ? meta.performers
      : track.artists.map((artist) => artist.name);
  const soloists = uniqueNames(rawPerformerCandidates).filter(
    (name) => !excludedSoloists.has(name.toLocaleLowerCase()),
  );

  const catalogNumber =
    extractCatalogToken(workTitle) ?? extractCatalogToken(track.title) ?? workInfo?.catalogNumber;
  const albumCatalogNumber = meta?.catalogNumber ?? track.catalogNumber;
  const recordingDate = meta?.recordingDate ?? track.recordingDate;
  const label = meta?.label ?? track.label;
  const discSubtitle = meta?.discSubtitle ?? track.discSubtitle;
  const materials =
    meta && meta.materials.length > 0 ? meta.materials : (input.albumMaterials ?? []);
  const composerId = workInfo?.composerId;
  const workRecordingCount =
    workInfo !== undefined ? (workInfo ? workInfo.recordingCount : 0) : undefined;

  return {
    ...(workId ? { workId } : {}),
    ...(workTitle ? { workTitle } : {}),
    ...(composerId ? { composerId } : {}),
    ...(composer ? { composer } : {}),
    ...(catalogNumber ? { catalogNumber } : {}),
    ...(workRecordingCount !== undefined ? { workRecordingCount } : {}),
    movementIndex,
    movementTotal,
    conductors,
    ensembles,
    soloists,
    ...(recordingDate ? { recordingDate } : {}),
    ...(label ? { label } : {}),
    ...(albumCatalogNumber ? { albumCatalogNumber } : {}),
    ...(discSubtitle ? { discSubtitle } : {}),
    movements,
    materials,
  };
};

export const getWorkContext = (
  session: Pick<PlaybackSessionSnapshot, "queue" | "index" | "current">,
): NowPlayingWorkContext | null => {
  const track = currentTrack ?? session.current;
  if (!track) return null;
  let classicalMeta: TrackClassicalMeta | null = null;
  let albumMaterials: AlbumMaterialItem[] = [];
  let workInfo: WorkNavigationInfo | null | undefined;
  if (track.source === "local" && isDbOpen()) {
    try {
      classicalMeta = getTrackClassicalMeta(track.id);
      if ((!classicalMeta || classicalMeta.materials.length === 0) && track.album?.id) {
        albumMaterials = getAlbumMaterials(track.album.id);
      }
      const activeIndex =
        session.index >= 0 &&
        session.index < session.queue.length &&
        session.queue[session.index]?.track.id === track.id
          ? session.index
          : session.queue.findIndex((item) => item.track.id === track.id);
      const activeItem = activeIndex >= 0 ? session.queue[activeIndex] : undefined;
      const candidateWorkId = (activeItem?.workId ?? track.workId ?? classicalMeta?.workId)?.trim();
      if (candidateWorkId) {
        workInfo = getWorkNavigationInfo(candidateWorkId);
      }
    } catch {
      classicalMeta = null;
      workInfo = undefined;
    }
  }
  return buildNowPlayingWorkContext({
    track,
    queue: session.queue,
    index: session.index,
    classicalMeta,
    albumMaterials,
    workInfo,
  });
};

export const snapshot = (): NowPlayingSnapshot => ({
  track: currentTrack,
  detail: currentDetail,
  position: lastPosition,
  playing,
  state: playState,
  speed: playSpeed,
  sendTimestamp: lastPositionAt || Date.now(),
});

export const lightSnapshot = snapshot;

export const clear = (): void => {
  currentTrack = null;
  currentDetail = null;
};
