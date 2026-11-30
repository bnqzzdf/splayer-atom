import type { CorePlayerProjectionEvent } from "@shared/types/coreEvents";
import type { PlaybackSessionSnapshot, Track } from "@shared/types/player";
import { useMediaStore } from "@/stores/media";
import { useStatusStore } from "@/stores/status";
import { useHistoryStore } from "@/stores/history";
import * as queue from "@/stores/queue";
import * as playback from "@/services/playback";
import * as autoClose from "@/services/autoClose";
import * as abLoop from "@/services/abLoop";
import * as lyricLoader from "@/services/lyric/loader";
import * as coverLoader from "@/services/coverLoader";
import { extractColorFromUrl } from "@/utils/color";
import { handleError } from "@/utils/errors";
import { ErrorCode } from "@shared/types/errors";
import { nowPlayingClient } from "@/core/nowPlayingClient";
import { hasReachedSeekTarget, isSeeking, refreshDevices } from "./index";

let sessionTrackReconcileGeneration = 0;

const isSameTrackIdentity = (
  left: Track | null | undefined,
  right: Track | null | undefined,
): boolean => {
  if (!left || !right) return left == null && right == null;
  if (left.source !== right.source || left.id !== right.id) return false;
  if (left.source !== "streaming") return true;
  return (left.serverId ?? "") === (right.serverId ?? "");
};

const reconcileSessionTrack = async (
  session: PlaybackSessionSnapshot,
  generation: number,
): Promise<void> => {
  const expected = session.current;
  if (!expected) return;
  try {
    const loaded = await nowPlayingClient.getCurrentPlayback();
    if (generation !== sessionTrackReconcileGeneration || !loaded.track) return;
    const status = useStatusStore();
    if (!isSameTrackIdentity(status.currentTrack, expected)) return;
    if (!isSameTrackIdentity(loaded.track, expected)) return;
    const media = useMediaStore();
    if (isSameTrackIdentity(media.track, expected)) return;

    media.clear();
    abLoop.reset();
    media.setTrack(loaded.track, loaded.detail ?? undefined);
    media.setPlaybackContext(queue.getQueueItem(session.index)?.context);
    status.trackLoading = false;
    status.duration = loaded.track.duration || status.duration;
    playback.setDuration(status.duration);
    void lyricLoader.loadForTrack(loaded.detail);
    extractColorFromUrl(loaded.track.cover ?? loaded.track.coverOriginal ?? null);
    void coverLoader.loadCoverForTrack(loaded.track);
    void useHistoryStore().record(loaded.track);
  } catch {
  }
};

const reconcileSessionPresentation = (session: PlaybackSessionSnapshot): void => {
  const generation = ++sessionTrackReconcileGeneration;
  const status = useStatusStore();
  const media = useMediaStore();
  if (!session.current) {
    status.trackLoading = false;
    media.clear();
    abLoop.reset();
    return;
  }
  if (isSameTrackIdentity(media.track, session.current)) {
    status.trackLoading = false;
    return;
  }
  status.trackLoading = session.active;
  void reconcileSessionTrack(session, generation);
};

export const handleEvent = async (event: CorePlayerProjectionEvent): Promise<void> => {
  const status = useStatusStore();
  switch (event.type) {
    case "trackLoaded": {
      sessionTrackReconcileGeneration++;
      const media = useMediaStore();
      media.setTrack(event.data.track, event.data.detail);
      media.setPlaybackContext(event.data.context);
      if (event.data.mediaInfo) media.enrichTrack(event.data.mediaInfo, event.data.detail);
      const projectedTrack = media.track ?? event.data.track;
      status.currentSource = event.data.source;
      status.duration = projectedTrack.duration || event.data.mediaInfo?.duration || 0;
      status.state = event.data.autoPlay ? "playing" : "paused";
      status.trackLoading = false;
      playback.setCurrentTime(0, { force: true });
      playback.setDuration(status.duration);
      playback.setPlaying(event.data.autoPlay);
      abLoop.reset();
      void lyricLoader.loadForTrack(event.data.detail ?? null);
      extractColorFromUrl(projectedTrack.cover ?? projectedTrack.coverOriginal ?? null);
      void coverLoader.loadCoverForTrack(projectedTrack);
      void useHistoryStore().record(projectedTrack);
      break;
    }
    case "status":
      status.output = event.data.output;
      if (event.data.state === "loading" || status.trackLoading) break;
      status.state = event.data.state;
      if (!isSeeking() || hasReachedSeekTarget(event.data.position)) {
        const adjusted = playback.setCurrentTime(event.data.position);
        status.position = adjusted;
        useMediaStore().updateLyricIndex(adjusted + status.lyricOffsetMs);
        if (event.data.state === "playing") abLoop.checkLoop(adjusted);
      }
      status.duration = event.data.duration;
      status.volume = event.data.volume;
      if (event.data.speed != null) {
        status.speed = event.data.speed;
        playback.setSpeed(event.data.speed);
      }
      playback.setDuration(event.data.duration);
      playback.setPlaying(event.data.state === "playing");
      break;
    case "position": {
      if (status.trackLoading) break;
      if (!hasReachedSeekTarget(event.data.position)) break;
      const adjusted = playback.setCurrentTime(event.data.position);
      status.position = adjusted;
      if (event.data.duration > 0) {
        status.duration = event.data.duration;
        playback.setDuration(event.data.duration);
      }
      useMediaStore().updateLyricIndex(adjusted + status.lyricOffsetMs);
      abLoop.checkLoop(adjusted);
      break;
    }
    case "error":
      status.trackLoading = false;
      if (event.data.error === ErrorCode.OUTPUT_DEVICE_REQUIRED) {
        status.outputSelectionRequest++;
      }
      handleError(event.data.error);
      break;
    case "deviceChanged": {
      refreshDevices();
      break;
    }
    case "session": {
      queue.applySession(event.data);
      const status = useStatusStore();
      status.playIndex = event.data.index;
      status.repeatMode = event.data.repeat;
      status.shuffleMode = event.data.shuffle;
      status.fmMode = event.data.mode === "personalFm";
      autoClose.applySnapshot(event.data.autoClose);
      reconcileSessionPresentation(event.data);
      break;
    }
  }
};
