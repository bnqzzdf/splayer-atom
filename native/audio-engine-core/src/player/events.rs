use std::sync::Arc;

use crate::shared::Shared;

#[derive(Clone, Debug)]
pub enum PlayerEvent {
    StateChanged { state: PlayerState },
    Ended,
    DirectTrackBoundary { duration: f64, generation: u64 },
    ProcessedTrackBoundary { duration: f64, generation: u64 },
    SourceError,
    Position { position: f64, duration: f64 },
    OutputStalled,
    OutputFailed,
}

pub type EventEmitter = Arc<dyn Fn(PlayerEvent) + Send + Sync>;

pub(super) fn playback_completion_event(shared: &Shared) -> PlayerEvent {
    if shared.is_decode_failed() {
        PlayerEvent::SourceError
    } else {
        PlayerEvent::Ended
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum PlayerState {
    Idle,
    Playing,
    Paused,
    Stopped,
}
