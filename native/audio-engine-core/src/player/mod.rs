use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Arc;
use std::thread::JoinHandle;

use anyhow::Result;
use ffmpeg_audio::HttpCancelHandle;
use parking_lot::Mutex;
use tracing::{debug, info};

use crate::audio_output::{AudioOutput, OutputFailureCallback};
use crate::decoder;
use crate::direct_runtime::DirectStageHandle;
use crate::direct_runtime::{DirectMonitor, DirectPlayback};
use crate::equalizer::Equalizer;
use crate::playback::PlaybackHandle;
use crate::shared::Shared;
use crate::tempo::StretchProcessor;

mod background;
mod events;
mod transition;

#[cfg(test)]
use events::playback_completion_event;
pub use events::{EventEmitter, PlayerEvent, PlayerState};
pub use transition::{LoadedPlayback, SeekTake};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AlsaPlaybackMode {
    Direct,
    Processed,
}

impl AlsaPlaybackMode {
    pub fn parse(value: &str) -> Result<Self> {
        match value {
            "direct" => Ok(Self::Direct),
            "processed" => Ok(Self::Processed),
            other => anyhow::bail!("未知 ALSA playback mode: {other}"),
        }
    }

    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Direct => "direct",
            Self::Processed => "processed",
        }
    }
}

pub struct InnerPlayer {
    output: Option<AudioOutput>,
    runtime: Option<PlaybackRuntime>,
    audio_duration: f64,
    cover_raw: Option<Vec<u8>>,
    state: PlayerState,
    seek_base: f64,
    current_source: Option<String>,
    target_volume: f32,
    fade_duration_ms: u64,
    cover_cache_dir: Option<String>,
    event_callback: Option<EventEmitter>,
    position_timer_stop: Option<Arc<AtomicBool>>,
    position_timer_handle: Option<JoinHandle<()>>,
    fade_cancel: Option<Arc<AtomicBool>>,
    fade_handle: Option<JoinHandle<()>>,
    selected_device: Option<String>,
    alsa_playback_mode: AlsaPlaybackMode,
    normalization_enabled: bool,
    clipping_protection_enabled: bool,
    equalizer: Arc<Mutex<Equalizer>>,
    tempo: Arc<Mutex<StretchProcessor>>,
    load_token: Arc<AtomicU64>,
    output_generation: Arc<AtomicU64>,
    original_sample_rate: u32,
    pending_load_handle: Option<HttpCancelHandle>,
}

enum PlaybackRuntime {
    Processed(ProcessedRuntime),
    Direct(Box<DirectPlayback>),
}

struct ProcessedRuntime {
    playback: Arc<PlaybackHandle>,
    shared: Arc<Shared>,
    decoder_thread: JoinHandle<decoder::DecoderData>,
    stage: decoder::ProcessedStageHandle,
}

impl ProcessedRuntime {
    fn stop(self) -> (Arc<Shared>, JoinHandle<decoder::DecoderData>) {
        self.stage.cancel();
        self.shared.stop();
        self.playback.stop();
        self.shared.drain_buffer();
        (self.shared, self.decoder_thread)
    }
}

const _: fn() = || {
    fn assert_send<T: Send>() {}
    assert_send::<InnerPlayer>();
};

impl InnerPlayer {
    fn processed(&self) -> Option<&ProcessedRuntime> {
        match &self.runtime {
            Some(PlaybackRuntime::Processed(runtime)) => Some(runtime),
            _ => None,
        }
    }

    fn direct(&self) -> Option<&DirectPlayback> {
        match &self.runtime {
            Some(PlaybackRuntime::Direct(runtime)) => Some(runtime),
            _ => None,
        }
    }

    fn direct_mut(&mut self) -> Option<&mut DirectPlayback> {
        match &mut self.runtime {
            Some(PlaybackRuntime::Direct(runtime)) => Some(runtime),
            _ => None,
        }
    }

    fn stop_runtime(&mut self) {
        match self.runtime.take() {
            Some(PlaybackRuntime::Processed(runtime)) => {
                let (_, thread) = runtime.stop();
                let _ = thread.join();
            }
            Some(PlaybackRuntime::Direct(runtime)) => {
                drop(runtime);
                self.output = None;
            }
            None => {}
        }
    }

    fn ensure_output(&self) -> Result<&AudioOutput> {
        self.output
            .as_ref()
            .ok_or_else(|| anyhow::anyhow!("processed playback 缺少已协商 ALSA 输出"))
    }

    pub fn make_failure_callback(&self, generation: u64) -> OutputFailureCallback {
        let Some(cb) = self.event_callback.as_ref().map(Arc::clone) else {
            return std::sync::Arc::new(|| {});
        };
        let active_generation = Arc::clone(&self.output_generation);
        std::sync::Arc::new(move || {
            if active_generation.load(Ordering::Acquire) == generation {
                cb(PlayerEvent::OutputFailed);
            }
        })
    }

    pub fn reserve_output_generation(&self) -> u64 {
        self.output_generation.fetch_add(1, Ordering::AcqRel) + 1
    }

    pub fn output_sample_rate(&self) -> u32 {
        self.output
            .as_ref()
            .map(|out| out.sample_rate())
            .unwrap_or(decoder::DEFAULT_TARGET_SAMPLE_RATE)
    }

    pub fn output_channels(&self) -> u16 {
        self.output
            .as_ref()
            .map(AudioOutput::channels)
            .unwrap_or(decoder::DEFAULT_OUTPUT_CHANNELS)
    }

    pub fn processed_stage_handle(&self) -> Option<decoder::ProcessedStageHandle> {
        self.processed().map(|runtime| runtime.stage.clone())
    }

    pub fn processed_gapless_staging_allowed(&self) -> bool {
        self.processed().is_some() && self.tempo.lock().is_bypass()
    }

    pub fn new() -> Result<Self> {
        let output = None;
        let initial_rate = decoder::DEFAULT_TARGET_SAMPLE_RATE;
        debug!("InnerPlayer 已创建");

        Ok(Self {
            output,
            runtime: None,
            audio_duration: 0.0,
            cover_raw: None,
            state: PlayerState::Idle,
            seek_base: 0.0,
            current_source: None,
            target_volume: 1.0,
            fade_duration_ms: 200,
            cover_cache_dir: None,
            event_callback: None,
            position_timer_stop: None,
            position_timer_handle: None,
            fade_cancel: None,
            fade_handle: None,
            selected_device: None,
            alsa_playback_mode: AlsaPlaybackMode::Processed,
            normalization_enabled: false,
            clipping_protection_enabled: true,
            equalizer: Arc::new(Mutex::new(Equalizer::new(
                initial_rate,
                decoder::DEFAULT_OUTPUT_CHANNELS,
            ))),
            tempo: Arc::new(Mutex::new(StretchProcessor::new(
                decoder::DEFAULT_OUTPUT_CHANNELS,
                initial_rate,
            ))),
            load_token: Arc::new(AtomicU64::new(0)),
            output_generation: Arc::new(AtomicU64::new(0)),
            original_sample_rate: decoder::DEFAULT_TARGET_SAMPLE_RATE,
            pending_load_handle: None,
        })
    }

    pub fn set_output_device(&mut self, device_id: Option<String>) -> Result<()> {
        if self.runtime_active() {
            anyhow::bail!("[Mode] 输出设备只能在旧播放 runtime 已释放后切换");
        }
        info!(device = ?device_id, "切换输出设备");
        self.selected_device = device_id;
        Ok(())
    }

    pub fn selected_device(&self) -> Option<&str> {
        self.selected_device.as_deref()
    }

    pub fn set_event_callback(&mut self, cb: EventEmitter) {
        self.stop_position_timer();
        self.cancel_fade();
        self.event_callback = Some(cb);
    }

    fn emit(&self, event: PlayerEvent) {
        if let Some(cb) = &self.event_callback {
            cb(event);
        }
    }

    pub fn emit_source_error(&self) {
        self.emit(PlayerEvent::SourceError);
    }

    pub fn set_cover_cache_dir(&mut self, dir: String) {
        self.cover_cache_dir = Some(dir);
    }

    pub fn cover_cache_dir(&self) -> Option<&str> {
        self.cover_cache_dir.as_deref()
    }

    pub fn is_normalization_enabled(&self) -> bool {
        self.normalization_enabled
    }

    fn direct_mode_selected(&self) -> bool {
        self.selected_device.as_deref().is_some_and(|device| {
            device.starts_with("diretta:")
                || (self.alsa_playback_mode == AlsaPlaybackMode::Direct
                    && crate::alsa::device::AlsaHwEndpoint::parse(device).is_ok())
        })
    }

    pub fn alsa_direct_selected(&self) -> bool {
        self.alsa_playback_mode == AlsaPlaybackMode::Direct
            && self
                .selected_device
                .as_deref()
                .is_some_and(|device| crate::alsa::device::AlsaHwEndpoint::parse(device).is_ok())
    }

    pub fn alsa_playback_mode(&self) -> AlsaPlaybackMode {
        self.alsa_playback_mode
    }

    pub fn set_alsa_playback_mode(&mut self, mode: AlsaPlaybackMode) -> Result<()> {
        if mode == self.alsa_playback_mode {
            return Ok(());
        }
        if self.runtime_active() {
            anyhow::bail!("[Mode] ALSA playback mode 只能在旧播放 runtime 已释放后切换");
        }
        self.alsa_playback_mode = mode;
        Ok(())
    }

    pub fn runtime_active(&self) -> bool {
        self.runtime.is_some()
    }

    pub fn direct_active(&self) -> bool {
        self.direct().is_some()
    }

    pub fn output_path(&self) -> Option<&'static str> {
        if let Some(playback) = self.direct() {
            return Some(playback.output_path());
        }
        self.processed().map(|_| "processed-pcm")
    }

    pub fn direct_monitor(&self) -> Option<(DirectMonitor, f64, u64)> {
        self.direct().map(|playback| {
            (
                playback.monitor(),
                playback.seek_base(),
                playback.transition_count(),
            )
        })
    }

    pub fn direct_stage_handle(&self) -> Option<DirectStageHandle> {
        self.direct().map(DirectPlayback::stage_handle)
    }

    pub fn commit_direct_gapless_boundary(
        &mut self,
        source: &str,
        duration: f64,
        cue_start_frame75: Option<u64>,
        cue_end_frame75: Option<u64>,
    ) -> Result<()> {
        let playback = self
            .direct_mut()
            .ok_or_else(|| anyhow::anyhow!("[Direct] 当前没有可提交的 gapless Direct runtime"))?;
        playback.commit_gapless_boundary(source, duration, cue_start_frame75, cue_end_frame75);
        self.cover_raw = None;
        self.current_source = Some(source.to_owned());
        self.audio_duration = duration;
        Ok(())
    }

    fn reject_direct_sample_change(&self, action: &str) -> Result<()> {
        if self.direct_active() || self.direct_mode_selected() {
            anyhow::bail!(
                "[Direct] Source Direct 要求保持原始音频数据；请先退出 Direct 模式再{action}"
            );
        }
        Ok(())
    }

    pub fn current_source(&self) -> Option<&str> {
        self.current_source.as_deref()
    }

    pub fn play(&mut self) -> Result<Option<String>> {
        if self.direct_active() || self.direct_mode_selected() {
            if self.state == PlayerState::Playing && self.is_finished() {
                self.stop_internal();
                self.state = PlayerState::Stopped;
                return Ok(self.current_source.clone());
            }
            return match self.state {
                PlayerState::Playing => Ok(None),
                PlayerState::Paused => {
                    let Some(playback) = self.direct_mut() else {
                        return Ok(self.current_source.clone());
                    };
                    playback.play()?;
                    self.state = PlayerState::Playing;
                    self.emit(PlayerEvent::StateChanged {
                        state: PlayerState::Playing,
                    });
                    self.start_position_timer();
                    Ok(None)
                }
                PlayerState::Stopped | PlayerState::Idle => Ok(self.current_source.clone()),
            };
        }

        if self.state == PlayerState::Playing && self.is_finished() {
            self.stop_internal();
            self.state = PlayerState::Stopped;
        }

        match self.state {
            PlayerState::Playing => Ok(None),
            PlayerState::Paused => {
                if self.processed().is_none() {
                    return Ok(self.current_source.clone());
                }

                self.cancel_fade();
                if let Some(playback) = self.processed().map(|runtime| &runtime.playback) {
                    playback.set_volume(0.0);
                    playback.play();
                }

                self.state = PlayerState::Playing;
                self.emit(PlayerEvent::StateChanged {
                    state: PlayerState::Playing,
                });
                self.start_position_timer();

                self.start_fade(0.0, self.target_volume, None);
                Ok(None)
            }
            PlayerState::Stopped | PlayerState::Idle => Ok(self.current_source.clone()),
        }
    }

    pub fn pause(&mut self) -> Result<()> {
        if self.state != PlayerState::Playing {
            return Ok(());
        }

        if self.direct_active() || self.direct_mode_selected() {
            if let Some(playback) = self.direct_mut() {
                playback.pause()?;
            }
            self.state = PlayerState::Paused;
            self.emit(PlayerEvent::StateChanged {
                state: PlayerState::Paused,
            });
            self.stop_position_timer();
            return Ok(());
        }

        self.state = PlayerState::Paused;
        self.emit(PlayerEvent::StateChanged {
            state: PlayerState::Paused,
        });

        let playback_for_callback = self
            .processed()
            .map(|runtime| Arc::clone(&runtime.playback));
        self.start_fade(
            self.target_volume,
            0.0,
            Some(Box::new(move || {
                if let Some(playback) = playback_for_callback {
                    playback.pause();
                }
            })),
        );

        self.stop_position_timer();
        Ok(())
    }

    pub fn pause_immediately(&mut self) -> Result<()> {
        if self.state != PlayerState::Playing {
            return Ok(());
        }
        if self.direct_active() || self.direct_mode_selected() {
            if let Some(playback) = self.direct_mut() {
                playback.pause()?;
            }
            self.state = PlayerState::Paused;
            self.emit(PlayerEvent::StateChanged {
                state: PlayerState::Paused,
            });
            self.stop_position_timer();
            return Ok(());
        }
        self.cancel_fade();
        if let Some(playback) = self.processed().map(|runtime| &runtime.playback) {
            playback.pause();
        }
        self.state = PlayerState::Paused;
        self.emit(PlayerEvent::StateChanged {
            state: PlayerState::Paused,
        });
        self.stop_position_timer();
        Ok(())
    }

    pub fn enter_paused_for_recovery(&mut self) {
        let recovery_position = self.position();
        self.cancel_fade();
        self.stop_position_timer();
        self.stop_runtime();
        self.output = None;
        self.seek_base = recovery_position;
        if self.state != PlayerState::Paused {
            self.state = PlayerState::Paused;
            self.emit(PlayerEvent::StateChanged {
                state: PlayerState::Paused,
            });
        }
    }

    pub fn stop(&mut self) {
        self.load_token.fetch_add(1, Ordering::AcqRel);
        if let Some(handle) = self.pending_load_handle.take() {
            handle.cancel();
        }
        self.stop_internal();
        self.current_source = None;
        self.state = PlayerState::Stopped;
        self.emit(PlayerEvent::StateChanged {
            state: PlayerState::Stopped,
        });
    }

    fn stop_internal(&mut self) {
        self.cancel_fade();
        self.stop_position_timer();
        self.stop_runtime();
        self.cover_raw = None;
        self.seek_base = 0.0;
    }

    pub fn set_volume(&mut self, volume: f32) -> Result<()> {
        if (volume - 1.0).abs() > f32::EPSILON {
            self.reject_direct_sample_change("调整软件音量")?;
        }
        self.target_volume = volume;
        if let Some(runtime) = self.processed() {
            runtime.playback.set_volume(volume);
        }
        Ok(())
    }

    pub fn volume(&self) -> f32 {
        self.target_volume
    }

    pub fn set_fade_duration(&mut self, duration_ms: u64) -> Result<()> {
        if duration_ms > 0 {
            self.reject_direct_sample_change("启用 fade")?;
        }
        self.fade_duration_ms = duration_ms;
        Ok(())
    }

    pub fn fade_duration(&self) -> u64 {
        self.fade_duration_ms
    }

    pub fn position(&self) -> f64 {
        if let Some(playback) = self.direct() {
            return playback.position();
        }
        match self.processed().map(|runtime| &runtime.shared) {
            Some(shared) if shared.track_transition_count() > 0 => shared.consumed_position(),
            Some(shared) => self.seek_base + shared.consumed_position(),
            None => self.seek_base,
        }
    }

    pub fn duration(&self) -> f64 {
        self.processed()
            .map(|runtime| &runtime.shared)
            .map(|shared| shared.track_duration())
            .filter(|duration| *duration > 0.0)
            .unwrap_or(self.audio_duration)
    }

    pub fn commit_processed_gapless_boundary(
        &mut self,
        source: &str,
        duration_secs: f64,
    ) -> Result<()> {
        anyhow::ensure!(
            self.processed().is_some(),
            "processed gapless boundary 没有活动 PCM runtime"
        );
        self.current_source = Some(source.to_owned());
        self.audio_duration = duration_secs.max(0.0);
        self.seek_base = 0.0;
        self.cover_raw = None;
        Ok(())
    }

    pub fn state(&self) -> PlayerState {
        self.state
    }

    pub fn cover_raw(&self) -> Option<&[u8]> {
        self.cover_raw.as_deref()
    }

    pub fn is_finished(&self) -> bool {
        if let Some(playback) = self.direct() {
            return playback.finished();
        }
        self.processed()
            .is_some_and(|runtime| runtime.shared.is_all_consumed())
    }

    pub fn set_normalization_enabled(&mut self, enabled: bool) -> Result<()> {
        if enabled {
            self.reject_direct_sample_change("启用 ReplayGain/Normalization")?;
        }
        self.normalization_enabled = enabled;
        if let Some(runtime) = self.processed() {
            runtime.shared.set_normalization_enabled(enabled);
        }
        Ok(())
    }

    pub fn normalization_enabled(&self) -> bool {
        self.normalization_enabled
    }

    pub fn set_clipping_protection_enabled(&mut self, enabled: bool) -> Result<()> {
        if self.direct_active() && enabled != self.clipping_protection_enabled {
            self.reject_direct_sample_change("调整削波保护")?;
        }
        self.clipping_protection_enabled = enabled;
        if let Some(runtime) = self.processed() {
            runtime.playback.set_clipping_protection(enabled);
        }
        Ok(())
    }

    pub fn clipping_protection_enabled(&self) -> bool {
        self.clipping_protection_enabled
    }

    pub fn set_equalizer_enabled(&mut self, enabled: bool) -> Result<()> {
        if enabled {
            self.reject_direct_sample_change("启用 EQ")?;
        }
        self.equalizer.lock().set_enabled(enabled);
        Ok(())
    }

    pub fn equalizer_enabled(&self) -> bool {
        self.equalizer.lock().enabled()
    }

    pub fn set_equalizer_bands(&mut self, gains_db: &[f32]) -> Result<()> {
        if gains_db.iter().any(|gain| gain.abs() > f32::EPSILON) {
            self.reject_direct_sample_change("调整 EQ")?;
        }
        self.equalizer.lock().set_band_gains(gains_db);
        Ok(())
    }

    pub fn set_preamp_gain(&mut self, db: f32) -> Result<()> {
        if db.abs() > f32::EPSILON {
            self.reject_direct_sample_change("调整 EQ 前级增益")?;
        }
        self.equalizer.lock().set_preamp_db(db);
        Ok(())
    }

    pub fn set_speed(&mut self, speed: f32) -> Result<()> {
        if (speed - 1.0).abs() > f32::EPSILON {
            self.reject_direct_sample_change("调整播放速度")?;
        }
        let bypass = {
            let mut tempo = self.tempo.lock();
            tempo.set_speed(speed);
            tempo.is_bypass()
        };
        if !bypass {
            if let Some(stage) = self.processed().map(|runtime| &runtime.stage) {
                stage.cancel();
            }
        }
        Ok(())
    }

    pub fn set_pitch(&mut self, semitones: i8) -> Result<()> {
        if semitones != 0 {
            self.reject_direct_sample_change("调整音调")?;
        }
        let bypass = {
            let mut tempo = self.tempo.lock();
            tempo.set_pitch(semitones);
            tempo.is_bypass()
        };
        if !bypass {
            if let Some(stage) = self.processed().map(|runtime| &runtime.stage) {
                stage.cancel();
            }
        }
        Ok(())
    }

    pub fn set_pitch_sync(&mut self, sync: bool) -> Result<()> {
        if self.direct_active() && sync != self.tempo.lock().pitch_sync() {
            self.reject_direct_sample_change("调整 tempo/pitch 同步")?;
        }
        let bypass = {
            let mut tempo = self.tempo.lock();
            tempo.set_pitch_sync(sync);
            tempo.is_bypass()
        };
        if !bypass {
            if let Some(stage) = self.processed().map(|runtime| &runtime.stage) {
                stage.cancel();
            }
        }
        Ok(())
    }

    pub fn speed(&self) -> f32 {
        self.tempo.lock().speed()
    }

    pub fn pitch_sync(&self) -> bool {
        self.tempo.lock().pitch_sync()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::equalizer::EQ_BAND_COUNT;
    use std::sync::atomic::{AtomicUsize, Ordering};

    #[test]
    fn decode_failure_emits_source_error() {
        let shared = Shared::new(48_000, 2);
        shared.mark_decode_failed();

        assert!(matches!(
            playback_completion_event(&shared),
            PlayerEvent::SourceError
        ));
    }

    #[test]
    fn clean_eof_emits_ended() {
        let shared = Shared::new(48_000, 2);

        assert!(matches!(
            playback_completion_event(&shared),
            PlayerEvent::Ended
        ));
    }

    #[cfg(not(feature = "diretta"))]
    #[test]
    fn direct_commit_is_mutually_exclusive_with_normal_audio_runtime() {
        let mut player = InnerPlayer::new().unwrap();
        let (_old, token) = player.take_for_async_load(HttpCancelHandle::new());
        let playback = DirectPlayback::fake(120.0, false);
        let metadata = crate::metadata::AudioMetadata {
            duration_secs: 120.0,
            sample_rate: 44_100,
            original_sample_rate: 44_100,
            channels: 2,
            bits_per_sample: 16,
            codec: "flac".into(),
            ..Default::default()
        };

        let committed = player
            .commit_direct_loaded(token, "direct-test.flac", false, metadata, playback)
            .unwrap();
        assert!(committed.is_some());
        assert!(player.direct().is_some());
        assert!(player.output.is_none());
        assert!(player.processed().is_none());
        assert_eq!(player.state(), PlayerState::Paused);
    }

    #[cfg(not(feature = "diretta"))]
    #[test]
    fn direct_play_pause_and_position_use_only_direct_runtime() {
        let mut player = InnerPlayer::new().unwrap();
        let (_old, token) = player.take_for_async_load(HttpCancelHandle::new());
        let playback = DirectPlayback::fake(120.0, false);
        let state = playback.fake_state();
        player
            .commit_direct_loaded(
                token,
                "direct-test.flac",
                false,
                crate::metadata::AudioMetadata {
                    duration_secs: 120.0,
                    ..Default::default()
                },
                playback,
            )
            .unwrap();

        state.set_position(12.5);
        assert_eq!(player.position(), 12.5);
        assert!(!state.playing());
        assert!(player.play().unwrap().is_none());
        assert!(state.playing());
        assert_eq!(player.state(), PlayerState::Playing);
        player.pause().unwrap();
        assert!(!state.playing());
        assert_eq!(player.state(), PlayerState::Paused);

        state.set_failed(true);
        assert!(player.direct().unwrap().failed());
        state.set_failed(false);
        state.set_finished(true);
        assert!(player.is_finished());
    }

    #[cfg(not(feature = "diretta"))]
    #[test]
    fn output_recovery_pause_keeps_source_position_but_releases_failed_runtime() {
        let mut player = InnerPlayer::new().unwrap();
        let (_old, token) = player.take_for_async_load(HttpCancelHandle::new());
        player
            .commit_direct_loaded(
                token,
                "direct-test.flac",
                false,
                crate::metadata::AudioMetadata {
                    duration_secs: 120.0,
                    ..Default::default()
                },
                DirectPlayback::fake(120.0, false),
            )
            .unwrap();
        let state = player.direct().unwrap().fake_state();
        state.set_position(12.5);
        player.play().unwrap();
        assert_eq!(player.state(), PlayerState::Playing);

        player.enter_paused_for_recovery();

        assert_eq!(player.state(), PlayerState::Paused);
        assert_eq!(player.current_source(), Some("direct-test.flac"));
        assert!(player.direct().is_none());
        assert_eq!(player.output_path(), None);
        assert!((player.position() - 12.5).abs() < 1e-9);
        assert_eq!(player.play().unwrap().as_deref(), Some("direct-test.flac"));
        assert_eq!(player.state(), PlayerState::Paused);
    }

    #[cfg(not(feature = "diretta"))]
    #[test]
    fn direct_rejects_all_sample_altering_controls_and_keeps_runtime_active() {
        let mut player = InnerPlayer::new().unwrap();
        let (_old, token) = player.take_for_async_load(HttpCancelHandle::new());
        player
            .commit_direct_loaded(
                token,
                "direct-test.flac",
                false,
                crate::metadata::AudioMetadata {
                    duration_secs: 120.0,
                    ..Default::default()
                },
                DirectPlayback::fake(120.0, false),
            )
            .unwrap();

        for error in [
            player.set_volume(0.5).unwrap_err(),
            player.set_fade_duration(200).unwrap_err(),
            player.set_normalization_enabled(true).unwrap_err(),
            player.set_clipping_protection_enabled(false).unwrap_err(),
            player.set_equalizer_enabled(true).unwrap_err(),
            player
                .set_equalizer_bands(&[1.0; EQ_BAND_COUNT])
                .unwrap_err(),
            player.set_preamp_gain(1.0).unwrap_err(),
            player.set_speed(1.1).unwrap_err(),
            player.set_pitch(1).unwrap_err(),
            player.set_pitch_sync(!player.pitch_sync()).unwrap_err(),
        ] {
            let text = error.to_string();
            assert!(text.contains("[Direct]"));
            assert!(text.contains("请先退出 Direct 模式"));
            assert!(player.direct_active());
        }

        player.set_volume(1.0).unwrap();
        player.set_fade_duration(0).unwrap();
        player.set_normalization_enabled(false).unwrap();
        player.set_clipping_protection_enabled(true).unwrap();
        player.set_equalizer_enabled(false).unwrap();
        player.set_equalizer_bands(&[0.0; EQ_BAND_COUNT]).unwrap();
        player.set_preamp_gain(0.0).unwrap();
        player.set_speed(1.0).unwrap();
        player.set_pitch(0).unwrap();
        assert!(player.direct_active());
    }

    #[cfg(not(feature = "diretta"))]
    #[test]
    fn direct_seek_keeps_mode_exclusive_while_runtime_is_in_flight() {
        let mut player = InnerPlayer::new().unwrap();
        player
            .set_output_device(Some("diretta:test".into()))
            .unwrap();
        let (_old, token) = player.take_for_async_load(HttpCancelHandle::new());
        let metadata = crate::metadata::AudioMetadata {
            duration_secs: 120.0,
            sample_rate: 44_100,
            original_sample_rate: 44_100,
            channels: 2,
            bits_per_sample: 16,
            codec: "flac".into(),
            ..Default::default()
        };
        player
            .commit_direct_loaded(
                token,
                "direct-test.flac",
                true,
                metadata,
                DirectPlayback::fake(120.0, true),
            )
            .unwrap();

        let take = player
            .take_for_async_direct_seek()
            .unwrap()
            .expect("Direct seek 应取得 Direct runtime");
        assert!(player.direct().is_none());
        assert!(player
            .set_volume(0.5)
            .unwrap_err()
            .to_string()
            .contains("[Direct]"));

        let mut playback = take.playback;
        assert_eq!(playback.seek_while_paused(42.0).unwrap(), 42.0);
        assert!(player.commit_direct_seeked(take.token, playback).unwrap());
        assert!(player.direct().is_some());
        assert!(player.output.is_none());
        assert!(player.processed().is_none());
        assert_eq!(player.position(), 42.0);
        assert_eq!(player.state(), PlayerState::Playing);
    }

    #[test]
    fn napi_event_callback_does_not_hold_the_node_event_loop_open() {
        let bindings = include_str!("../../../audio-engine/src/bindings/player.rs");
        let on_event = bindings
            .split("pub fn on_event")
            .nth(1)
            .and_then(|tail| tail.split("pub async fn load").next())
            .expect("on_event binding should exist");
        assert!(
            on_event.contains(".weak::<true>()"),
            "persistent player events must not keep the Node event loop alive"
        );
    }

    #[test]
    fn direct_napi_load_and_seek_never_invoke_the_normal_audio_pipeline() {
        let bindings = include_str!("../../../audio-engine/src/bindings/player.rs");
        let direct_load = bindings
            .split("        if let Some(target) = direct_target {")
            .nth(1)
            .and_then(|tail| {
                tail.split("        let source_for_decoder = source.clone();")
                    .next()
            })
            .expect("Direct load branch should exist");
        for forbidden in [
            "Shared::new",
            "AudioOutput::new",
            "decoder::prepare_decode",
            "decoder::start_prepared_decode",
            "decoder::resume_decode",
        ] {
            assert!(
                !direct_load.contains(forbidden),
                "Direct load must not invoke normal audio path {forbidden}"
            );
        }
        assert!(!bindings.contains("DIRECT_RESTART_DELAY"));
        assert!(!bindings.contains("for attempt in 0..2"));
        assert!(direct_load.contains("player.stop();"));

        let direct_seek = bindings
            .split("        let direct_take = {")
            .nth(1)
            .and_then(|tail| tail.split("        let take = {").next())
            .expect("Direct seek branch should exist");
        for forbidden in [
            "Shared::new",
            "decoder::resume_decode",
            "commit_seeked(",
            "self.load(",
        ] {
            assert!(
                !direct_seek.contains(forbidden),
                "Direct seek must not fall back to normal path {forbidden}"
            );
        }
    }

    #[test]
    fn alsa_mode_is_explicit_and_does_not_turn_hw_output_direct_by_default() {
        let mut player = InnerPlayer::new().unwrap();
        player
            .set_output_device(Some("alsa:hw:CARD=USB_AUDIO,DEV=0".into()))
            .unwrap();
        assert_eq!(player.alsa_playback_mode(), AlsaPlaybackMode::Processed);
        assert!(!player.alsa_direct_selected());

        player
            .set_alsa_playback_mode(AlsaPlaybackMode::Direct)
            .unwrap();
        assert!(player.alsa_direct_selected());
        assert!(player.direct_mode_selected());
    }

    #[test]
    fn alsa_mode_cannot_flip_under_an_active_runtime() {
        let mut player = InnerPlayer::new().unwrap();
        let (_old, token) = player.take_for_async_load(HttpCancelHandle::new());
        player
            .commit_direct_loaded(
                token,
                "direct-test.flac",
                false,
                crate::metadata::AudioMetadata {
                    duration_secs: 120.0,
                    ..Default::default()
                },
                DirectPlayback::fake(120.0, false),
            )
            .unwrap();

        assert!(player
            .set_alsa_playback_mode(AlsaPlaybackMode::Direct)
            .unwrap_err()
            .to_string()
            .contains("旧播放 runtime 已释放后切换"));
    }

    #[test]
    fn dormant_processed_settings_do_not_block_direct_mode_selection() {
        let mut player = InnerPlayer::new().unwrap();
        player.set_volume(0.8).unwrap();
        player.set_normalization_enabled(true).unwrap();
        player.set_equalizer_enabled(true).unwrap();
        player.set_speed(1.25).unwrap();
        player
            .set_output_device(Some("alsa:hw:CARD=USB_AUDIO,DEV=0".into()))
            .unwrap();
        player
            .set_alsa_playback_mode(AlsaPlaybackMode::Direct)
            .unwrap();

        assert!(player.alsa_direct_selected());
        assert!((player.volume() - 0.8).abs() < f32::EPSILON);
        assert!(player.normalization_enabled());
        assert!(player.equalizer_enabled());
        assert!((player.speed() - 1.25).abs() < f32::EPSILON);
    }

    #[test]
    fn output_device_cannot_change_under_an_active_runtime() {
        let mut player = InnerPlayer::new().unwrap();
        let (_old, token) = player.take_for_async_load(HttpCancelHandle::new());
        player
            .commit_direct_loaded(
                token,
                "direct-test.flac",
                false,
                crate::metadata::AudioMetadata {
                    duration_secs: 120.0,
                    ..Default::default()
                },
                DirectPlayback::fake(120.0, false),
            )
            .unwrap();
        assert!(player
            .set_output_device(Some("alsa:hw:CARD=USB_AUDIO,DEV=0".into()))
            .unwrap_err()
            .to_string()
            .contains("旧播放 runtime 已释放后切换"));
    }

    #[test]
    fn stale_output_failure_callback_is_ignored() {
        let mut player = InnerPlayer::new().unwrap();
        let calls = Arc::new(AtomicUsize::new(0));
        let calls_for_event = Arc::clone(&calls);
        player.set_event_callback(Arc::new(move |event| {
            if matches!(event, PlayerEvent::OutputFailed) {
                calls_for_event.fetch_add(1, Ordering::Relaxed);
            }
        }));

        let generation = player.reserve_output_generation();
        let callback = player.make_failure_callback(generation);
        callback();
        assert_eq!(calls.load(Ordering::Relaxed), 1);

        player.reserve_output_generation();
        callback();
        assert_eq!(calls.load(Ordering::Relaxed), 1);
    }
}
