import type { JsMusicMetadata } from "@splayer/audio-engine";
import type { PlaybackStageResult, PlaybackContext, Track } from "@shared/types/player";
import { getPlayer } from "@main/services/engine";
import { directCueSegmentFromTrack, setActiveCueTrack } from "@main/services/playerTimeline";
import {
  localMediaInfoFromNativeMetadata,
  nextPlayerLoadSeq,
  trackDetailFromNativeMetadata,
} from "@main/services/playerLoad";
import { pruneDirectInputs } from "@main/atom/directInput";
import { playerLog } from "@main/utils/logger";
import * as neteaseScrobble from "@main/services/neteaseScrobble";
import * as listenbrainz from "@main/services/listenbrainz";
import { beginCorePlayStats } from "@main/services/headlessPlayStats";

const nativeStageGeneration = (generation: number): number =>
  Math.max(0, Math.min(0xffff_ffff, Math.trunc(generation)));

const stagedMetadata = (meta: JsMusicMetadata): PlaybackStageResult => {
  const detail = trackDetailFromNativeMetadata(meta);
  return {
    staged: true,
    detail,
    mediaInfo: localMediaInfoFromNativeMetadata(meta, detail.quality),
  };
};

const completeGaplessBoundary = (
  source: string,
  durationMs: number,
  track: Track | undefined,
  context: PlaybackContext | undefined,
  directCue: boolean,
): void => {
  void pruneDirectInputs(source);
  setActiveCueTrack(track, directCue);
  nextPlayerLoadSeq();
  if (!track) return;
  beginCorePlayStats({ ...track, duration: track.duration || durationMs }, true);
  neteaseScrobble.onTrackLoaded(track, context, durationMs, true);
  listenbrainz.onTrackLoaded(track, durationMs, true);
};

/** 使用现有 native Direct runtime 预备同 wire-format 下一首。 */
export const stageDirectPlaybackNext = async (
  source: string,
  durationMs: number,
  generation: number,
  cueStartFrame75?: number,
  cueEndFrame75?: number,
): Promise<PlaybackStageResult> => {
  try {
    const player = getPlayer();
    const staged = await player.stageDirectNext(
      source,
      Math.max(0, durationMs) / 1000,
      nativeStageGeneration(generation),
      cueStartFrame75,
      cueEndFrame75,
    );
    if (!staged) return { staged: false };

    try {
      const meta = await player.probeMetadata(source);
      return stagedMetadata(meta);
    } catch (error) {
      playerLog.debug(`Direct staging metadata probe 未命中: ${String(error)}`);
      return { staged: true };
    }
  } catch (error) {
    playerLog.debug(`Direct gapless staging 未命中: ${String(error)}`);
    return { staged: false };
  }
};

export const cancelDirectPlaybackNext = (): void => {
  getPlayer().cancelDirectNext();
};

/** 只准备 decoder/resampler；不会切换当前 Track，也不会创建第二个 ALSA runtime。 */
export const stageProcessedPlaybackNext = async (
  source: string,
  generation: number,
): Promise<PlaybackStageResult> => {
  const meta = await getPlayer().stageProcessedNext(source, nativeStageGeneration(generation));
  return meta ? stagedMetadata(meta) : { staged: false };
};

export const cancelProcessedPlaybackNext = (): void => {
  getPlayer().cancelProcessedNext();
};

// 边界已经由 Direct runtime 完成，重复 load 会中断连续输出。
export const commitDirectPlaybackBoundary = (
  source: string,
  durationMs: number,
  track?: Track,
  context?: PlaybackContext,
): void => {
  const segment = directCueSegmentFromTrack(track);
  getPlayer().commitDirectGaplessBoundary(
    source,
    Math.max(0, durationMs) / 1000,
    segment?.startFrame75,
    segment?.endFrame75,
  );
  completeGaplessBoundary(source, durationMs, track, context, segment != null);
};

/** DAC-side boundary 后提交 native 当前 source，并启动下一首的统计/上报会话。 */
export const commitProcessedPlaybackBoundary = (
  source: string,
  durationMs: number,
  track?: Track,
  context?: PlaybackContext,
): void => {
  getPlayer().commitProcessedGaplessBoundary(source, Math.max(0, durationMs) / 1000);
  completeGaplessBoundary(source, durationMs, track, context, false);
};
