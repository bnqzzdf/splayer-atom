import type { PlaybackContext, Track } from "@shared/types/player";
import type { NeteaseScrobbleMode } from "@shared/types/settings";
import {
  neteaseScrobbleThresholdMs,
  toNeteaseScrobbleTrack,
  type NeteaseScrobbleTrack,
} from "@shared/utils/neteaseScrobble";
import { store } from "@main/store";
import { callNetease, getNeteaseCookies } from "@main/apis/netease";
import { neteaseLog } from "@main/utils/logger";
import { createPlayProgress } from "@main/services/playProgress";

let current: NeteaseScrobbleTrack | null = null;
let lastPositionMs = 0;
let cycleId = 0;

const isLoggedIn = (): boolean => Boolean(getNeteaseCookies().MUSIC_U);

const isScrobbleEnabled = (): boolean => Boolean(store.get("system.neteaseScrobbleEnabled"));

const scrobbleApi = (): string => {
  const mode = (store.get("system.neteaseScrobbleMode") || "ncbl") as NeteaseScrobbleMode;
  return mode === "ncbl" ? "scrobble_v1" : "scrobble";
};

const ensureScrobbleOk = (api: string, res: { body: any }): void => {
  if (res.body?.code === 200 || res.body?.data === "success") return;
  const msg = res.body?.msg || res.body?.message || JSON.stringify(res.body);
  throw new Error(`${api}: ${msg}`);
};

const submit = (track: NeteaseScrobbleTrack, playedMs: number): void => {
  if (!isLoggedIn()) return;
  const requestCycleId = cycleId;
  const playedSec = Math.max(1, Math.min(track.durationSec, Math.round(playedMs / 1000)));
  const api = scrobbleApi();
  callNetease(api, {
    id: track.id,
    sourceid: track.sourceId,
    source: track.sourceType,
    sourceType: track.sourceType,
    resourceType: track.resourceType,
    time: playedSec,
    total: track.durationSec,
    name: track.title,
    artist: track.artist,
    bitrate: track.bitrate,
    level: track.level,
    fee: track.fee,
  })
    .then((res) => {
      ensureScrobbleOk(api, res);
      if (requestCycleId === cycleId) neteaseLog.debug(`听歌打卡(${api}): ${track.title}`);
    })
    .catch((err) => {
      if (requestCycleId === cycleId) neteaseLog.warn(`听歌打卡失败(${api}):`, err);
    });
};

const progress = createPlayProgress<NeteaseScrobbleTrack>({
  onThreshold: submit,
  shouldFire: isScrobbleEnabled,
  thresholdMs: neteaseScrobbleThresholdMs,
});

export const onTrackLoaded = (
  track: Track | null,
  context: PlaybackContext | undefined,
  durationMs: number,
  autoPlay: boolean,
): void => {
  cycleId++;
  current = toNeteaseScrobbleTrack(track, context, durationMs);
  progress.load(current?.durationSec ?? 0, current, autoPlay);
  lastPositionMs = 0;
};

export const onState = (playing: boolean): void => {
  progress.setPlaying(playing);
};

export const onPosition = (positionMs: number): void => {
  if (current && progress.hasFired()) {
    const limit = progress.thresholdMs();
    const returnedBeforeThreshold = lastPositionMs >= limit && positionMs < limit;
    const jumpedBack = positionMs + 1000 < lastPositionMs;
    if (positionMs < limit && (returnedBeforeThreshold || jumpedBack)) {
      cycleId++;
      progress.rearm();
    }
  }
  lastPositionMs = positionMs;
  progress.tick();
};

export const onEnded = (): void => {
  cycleId++;
  progress.end();
  current = null;
  lastPositionMs = 0;
};
