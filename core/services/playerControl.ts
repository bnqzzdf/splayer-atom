
import { getPlayer } from "@main/services/engine";
import * as playbackSession from "@main/services/playbackSession";

const seek = (positionMs: number): Promise<void> => {
  return playbackSession.seek(positionMs);
};

export const playerControl = {
  play: (): void => void playbackSession.play().catch(() => {}),
  pause: (): void => playbackSession.pause(),
  stop: (): void => playbackSession.stop(),
  next: (): void => void playbackSession.next(),
  prev: (): void => void playbackSession.prev(),
  seek,
  setVolume: (volume: number): void => {
    playbackSession.assertSampleProcessingAvailable();
    getPlayer().setVolume(volume);
  },
  setSpeed: (speed: number): void => {
    playbackSession.assertSampleProcessingAvailable();
    getPlayer().setSpeed(speed);
  },
  setPitch: (semitones: number): void => {
    playbackSession.assertSampleProcessingAvailable();
    getPlayer().setPitch(semitones);
  },
  setPitchSync: (enabled: boolean): void => {
    playbackSession.assertSampleProcessingAvailable();
    getPlayer().setPitchSync(enabled);
  },
  setNormalizationEnabled: (enabled: boolean): void => {
    playbackSession.assertSampleProcessingAvailable();
    getPlayer().setNormalizationEnabled(enabled);
  },
  setEqualizerBands: (bands: number[]): void => {
    playbackSession.assertSampleProcessingAvailable();
    getPlayer().setEqualizerBands(bands);
  },
  setPreampGain: (preamp: number): void => {
    playbackSession.assertSampleProcessingAvailable();
    getPlayer().setPreampGain(preamp);
  },
  setEqualizerEnabled: (enabled: boolean): void => {
    playbackSession.assertSampleProcessingAvailable();
    getPlayer().setEqualizerEnabled(enabled);
  },
  setFadeDuration: (durationMs: number): void => {
    playbackSession.assertSampleProcessingAvailable();
    getPlayer().setFadeDuration(durationMs);
  },
  reinitOutput: (): Promise<void> => playbackSession.reinitOutput(),
  getPosition: (): number => playbackSession.getPlaybackStatus().position,
};
