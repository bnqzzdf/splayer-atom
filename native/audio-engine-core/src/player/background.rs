use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::thread;
use std::time::Duration;

use super::events::playback_completion_event;
use super::{InnerPlayer, PlayerEvent, PlayerState};
use crate::direct_runtime::DirectFailureKind;
use crate::playback::PlaybackHandle;

const FADE_STEPS: u32 = 20;

fn fade_volume(
    playback: &PlaybackHandle,
    from: f32,
    to: f32,
    duration_ms: u64,
    cancel: &AtomicBool,
) {
    if duration_ms == 0 {
        playback.set_volume(to);
        return;
    }
    let step_duration = Duration::from_millis(duration_ms / u64::from(FADE_STEPS));
    for step in 1..=FADE_STEPS {
        if cancel.load(Ordering::Relaxed) {
            return;
        }
        let progress = step as f32 / FADE_STEPS as f32;
        playback.set_volume(from + (to - from) * progress);
        sleep_unless_stopped(cancel, step_duration);
    }
}

fn sleep_unless_stopped(flag: &AtomicBool, total: Duration) {
    const SLICE: Duration = Duration::from_millis(10);
    let mut remaining = total;
    while !flag.load(Ordering::Relaxed) && !remaining.is_zero() {
        let step = remaining.min(SLICE);
        thread::sleep(step);
        remaining -= step;
    }
}

impl InnerPlayer {
    pub(super) fn cancel_fade(&mut self) {
        if let Some(flag) = self.fade_cancel.take() {
            flag.store(true, Ordering::Relaxed);
        }
        if let Some(handle) = self.fade_handle.take() {
            let _ = handle.join();
        }
    }

    pub(super) fn start_fade(
        &mut self,
        from: f32,
        to: f32,
        on_complete: Option<Box<dyn FnOnce() + Send>>,
    ) {
        self.cancel_fade();

        let cancel = Arc::new(AtomicBool::new(false));
        self.fade_cancel = Some(Arc::clone(&cancel));

        if let Some(runtime) = self.processed() {
            let playback = Arc::clone(&runtime.playback);
            let fade_ms = self.fade_duration_ms;
            let handle = thread::spawn(move || {
                fade_volume(&playback, from, to, fade_ms, &cancel);
                if !cancel.load(Ordering::Relaxed) {
                    if let Some(callback) = on_complete {
                        callback();
                    }
                }
            });
            self.fade_handle = Some(handle);
        }
    }

    pub(super) fn start_position_timer(&mut self) {
        self.stop_position_timer();

        let stop_flag = Arc::new(AtomicBool::new(false));
        self.position_timer_stop = Some(Arc::clone(&stop_flag));

        if let Some((monitor, seek_base, initial_transition_count)) = self.direct_monitor() {
            let cb = match &self.event_callback {
                Some(cb) => Arc::clone(cb),
                None => return,
            };
            let handle = thread::spawn(move || {
                let mut last_transition_count = initial_transition_count;
                while !stop_flag.load(Ordering::Relaxed) {
                    let transition_count = monitor.transition_count();
                    if transition_count != last_transition_count {
                        for _ in last_transition_count..transition_count {
                            cb(PlayerEvent::DirectTrackBoundary {
                                duration: monitor.duration(),
                                generation: monitor.boundary_generation(),
                            });
                        }
                        last_transition_count = transition_count;
                    }
                    let position = if transition_count == initial_transition_count {
                        seek_base + monitor.consumed_position()
                    } else {
                        monitor.consumed_position()
                    };
                    let duration = monitor.duration();
                    cb(PlayerEvent::Position { position, duration });
                    if let Some(failure) = monitor.failure_kind() {
                        match failure {
                            DirectFailureKind::Source => cb(PlayerEvent::SourceError),
                            DirectFailureKind::Output => cb(PlayerEvent::OutputFailed),
                        }
                        break;
                    }
                    if monitor.finished() {
                        cb(PlayerEvent::Ended);
                        cb(PlayerEvent::StateChanged {
                            state: PlayerState::Stopped,
                        });
                        break;
                    }
                    sleep_unless_stopped(&stop_flag, Duration::from_millis(200));
                }
            });
            self.position_timer_handle = Some(handle);
            return;
        }

        let shared = match self.processed() {
            Some(runtime) => Arc::clone(&runtime.shared),
            None => return,
        };
        let cb = match &self.event_callback {
            Some(cb) => Arc::clone(cb),
            None => return,
        };
        let seek_base = self.seek_base;
        let initial_duration = self.duration();
        let initial_transition_count = shared.track_transition_count();
        let playback = self
            .processed()
            .map(|runtime| Arc::clone(&runtime.playback));

        let handle = thread::spawn(move || {
            const STALL_THRESHOLD_TICKS: u32 = 6;
            let mut last_consumed = shared.samples_consumed_count();
            let mut stall_ticks: u32 = 0;
            let mut last_transition_count = initial_transition_count;

            while !stop_flag.load(Ordering::Relaxed) {
                let transition_count = shared.track_transition_count();
                if transition_count != last_transition_count {
                    for _ in last_transition_count..transition_count {
                        cb(PlayerEvent::ProcessedTrackBoundary {
                            duration: shared.track_duration(),
                            generation: shared.track_boundary_generation(),
                        });
                    }
                    last_transition_count = transition_count;
                }
                let consumed = shared.samples_consumed_count();
                let position = if transition_count == initial_transition_count {
                    seek_base + shared.consumed_position()
                } else {
                    shared.consumed_position()
                };
                let duration = {
                    let current = shared.track_duration();
                    if current > 0.0 {
                        current
                    } else {
                        initial_duration
                    }
                };
                cb(PlayerEvent::Position { position, duration });

                if shared.is_all_consumed() {
                    cb(playback_completion_event(&shared));
                    cb(PlayerEvent::StateChanged {
                        state: PlayerState::Stopped,
                    });
                    if let Some(playback) = &playback {
                        playback.pause();
                    }
                    break;
                }

                if consumed == last_consumed && !shared.is_buffer_empty() {
                    stall_ticks += 1;
                    if stall_ticks >= STALL_THRESHOLD_TICKS {
                        cb(PlayerEvent::OutputStalled);
                        stall_ticks = 0;
                    }
                } else {
                    stall_ticks = 0;
                }
                last_consumed = consumed;

                sleep_unless_stopped(&stop_flag, Duration::from_millis(200));
            }
        });
        self.position_timer_handle = Some(handle);
    }

    pub(super) fn stop_position_timer(&mut self) {
        if let Some(flag) = self.position_timer_stop.take() {
            flag.store(true, Ordering::Relaxed);
        }
        if let Some(handle) = self.position_timer_handle.take() {
            let _ = handle.join();
        }
    }
}
