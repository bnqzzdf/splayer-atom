export const defaultScrobbleThresholdMs = (durationSec: number): number =>
  durationSec <= 30 ? Infinity : Math.min(durationSec / 2, 240) * 1000;

export interface PlayProgressOptions<T> {
  onThreshold: (payload: T, playedMs: number) => void;
  thresholdMs?: (durationSec: number) => number;
  shouldFire?: () => boolean;
}

export interface PlayProgress<T> {
  load: (durationSec: number, payload: T | null, playing: boolean) => void;
  setPlaying: (playing: boolean) => void;
  tick: () => void;
  rearm: () => void;
  end: () => void;
  reset: () => void;
  elapsedMs: () => number;
  thresholdMs: () => number;
  hasFired: () => boolean;
}

export const createPlayProgress = <T>(options: PlayProgressOptions<T>): PlayProgress<T> => {
  const computeThreshold = options.thresholdMs ?? defaultScrobbleThresholdMs;
  let payload: T | null = null;
  let durationSec = 0;
  let playedMs = 0;
  let playSince: number | null = null;
  let fired = false;

  const elapsedMs = (): number => playedMs + (playSince != null ? Date.now() - playSince : 0);
  const thresholdMs = (): number => (payload != null ? computeThreshold(durationSec) : Infinity);

  const maybeFire = (): void => {
    if (payload == null || fired) return;
    const played = elapsedMs();
    if (played < thresholdMs()) return;
    if (options.shouldFire && !options.shouldFire()) return;
    fired = true;
    options.onThreshold(payload, played);
  };

  const settle = (): void => {
    if (playSince != null) {
      playedMs += Date.now() - playSince;
      playSince = null;
    }
    maybeFire();
  };

  const clear = (): void => {
    payload = null;
    durationSec = 0;
    playedMs = 0;
    playSince = null;
    fired = false;
  };

  return {
    load: (nextDurationSec, nextPayload, playing) => {
      settle();
      clear();
      payload = nextPayload;
      durationSec = nextDurationSec;
      playSince = nextPayload != null && playing ? Date.now() : null;
    },
    setPlaying: (playing) => {
      if (payload == null) return;
      if (playing) {
        if (playSince == null) playSince = Date.now();
      } else if (playSince != null) {
        playedMs += Date.now() - playSince;
        playSince = null;
      }
      maybeFire();
    },
    tick: maybeFire,
    rearm: () => {
      if (payload == null) return;
      const wasPlaying = playSince != null;
      playedMs = 0;
      fired = false;
      playSince = wasPlaying ? Date.now() : null;
    },
    end: () => {
      settle();
      clear();
    },
    reset: clear,
    elapsedMs,
    thresholdMs,
    hasFired: () => fired,
  };
};
