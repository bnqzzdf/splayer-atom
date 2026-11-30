use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::thread::JoinHandle;

use crate::alsa::format::AlsaPcmFormat;
use crate::audio_output::AudioOutput;
use crate::decoder;
use crate::direct_runtime::DirectPlayback;
use crate::equalizer::Equalizer;
use crate::metadata::AudioMetadata;
use crate::playback::PlaybackHandle;
use crate::shared::Shared;
use crate::tempo::StretchProcessor;
use anyhow::Result;
use ffmpeg_audio::HttpCancelHandle;
use parking_lot::Mutex;

use super::{InnerPlayer, PlaybackRuntime, PlayerEvent, PlayerState, ProcessedRuntime};

pub struct OldThreads {
    pub decoder_thread: Option<JoinHandle<decoder::DecoderData>>,
    pub position_timer: Option<JoinHandle<()>>,
    pub fade_handle: Option<JoinHandle<()>>,
    pub direct_playback: Option<DirectPlayback>,
}

impl OldThreads {
    pub fn join_aux(self) -> Option<JoinHandle<decoder::DecoderData>> {
        drop(self.direct_playback);
        let aux = [self.position_timer, self.fade_handle];
        for h in aux.into_iter().flatten() {
            let _ = h.join();
        }
        self.decoder_thread
    }
}

pub struct DirectSeekTake {
    pub playback: DirectPlayback,
    pub token: u64,
}

pub struct SeekTake {
    pub old_threads: OldThreads,
    pub normalization_enabled: bool,
    pub normalization_gain: f32,
    pub current_source: Option<String>,
    pub was_playing: bool,
    pub original_sample_rate: u32,
    pub output_sample_rate: u32,
    pub output_channels: u16,
    pub output_format: AlsaPcmFormat,
    pub volume: f32,
    pub clipping_protection: bool,
    pub token: u64,
    pub equalizer: Arc<Mutex<Equalizer>>,
    pub tempo: Arc<Mutex<StretchProcessor>>,
}

pub struct LoadedPlayback {
    pub metadata: AudioMetadata,
    pub decode_handle: JoinHandle<decoder::DecoderData>,
    pub processed_stage: decoder::ProcessedStageHandle,
    pub shared: Arc<Shared>,
    pub output: AudioOutput,
    pub cancel: Option<HttpCancelHandle>,
}

impl InnerPlayer {
    pub fn take_for_async_load(&mut self, handle: HttpCancelHandle) -> (OldThreads, u64) {
        let token = self.load_token.fetch_add(1, Ordering::AcqRel) + 1;
        if let Some(previous) = self.pending_load_handle.replace(handle) {
            previous.cancel();
        }
        if let Some(flag) = self.fade_cancel.take() {
            flag.store(true, Ordering::Relaxed);
        }
        if let Some(flag) = self.position_timer_stop.take() {
            flag.store(true, Ordering::Relaxed);
        }

        let (decoder_thread, direct_playback) = match self.runtime.take() {
            Some(PlaybackRuntime::Processed(runtime)) => {
                let (_, thread) = runtime.stop();
                (Some(thread), None)
            }
            Some(PlaybackRuntime::Direct(runtime)) => (None, Some(*runtime)),
            None => (None, None),
        };
        self.cover_raw = None;
        self.seek_base = 0.0;
        self.equalizer.lock().reset_state();
        self.tempo.lock().reset();

        let old_threads = OldThreads {
            decoder_thread,
            position_timer: self.position_timer_handle.take(),
            fade_handle: self.fade_handle.take(),
            direct_playback,
        };
        (old_threads, token)
    }

    pub fn is_load_token_current(&self, token: u64) -> bool {
        token == self.load_token.load(Ordering::Acquire)
    }

    pub fn load_token_handle(&self) -> Arc<AtomicU64> {
        Arc::clone(&self.load_token)
    }

    pub fn equalizer_handle(&self) -> Arc<Mutex<Equalizer>> {
        Arc::clone(&self.equalizer)
    }

    pub fn tempo_handle(&self) -> Arc<Mutex<StretchProcessor>> {
        Arc::clone(&self.tempo)
    }

    pub fn clear_pending_load(&mut self, token: u64) {
        if self.is_load_token_current(token) {
            self.pending_load_handle = None;
        }
    }

    pub fn take_for_async_direct_seek(&mut self) -> Result<Option<DirectSeekTake>> {
        if !self.direct_active() {
            return Ok(None);
        }
        if self.state == PlayerState::Playing {
            if let Some(playback) = self.direct_mut() {
                playback.pause()?;
            }
        }
        self.stop_position_timer();
        let token = self.load_token.fetch_add(1, Ordering::AcqRel) + 1;
        let Some(PlaybackRuntime::Direct(playback)) = self.runtime.take() else {
            anyhow::bail!("Direct seek 运行态已丢失");
        };
        let playback = *playback;
        self.seek_base = playback.position();
        Ok(Some(DirectSeekTake { playback, token }))
    }

    pub fn take_for_async_seek(&mut self) -> Option<SeekTake> {
        self.processed()?;
        let output_format = self.output.as_ref()?.format();

        let token = self.load_token.fetch_add(1, Ordering::AcqRel) + 1;
        if let Some(flag) = self.fade_cancel.take() {
            flag.store(true, Ordering::Relaxed);
        }
        if let Some(flag) = self.position_timer_stop.take() {
            flag.store(true, Ordering::Relaxed);
        }

        let Some(PlaybackRuntime::Processed(runtime)) = self.runtime.take() else {
            return None;
        };
        let (shared, decoder_thread) = runtime.stop();

        let old_threads = OldThreads {
            decoder_thread: Some(decoder_thread),
            position_timer: self.position_timer_handle.take(),
            fade_handle: self.fade_handle.take(),
            direct_playback: None,
        };

        let norm_enabled = shared.is_normalization_enabled();
        let norm_gain = shared.normalization_gain();

        Some(SeekTake {
            old_threads,
            normalization_enabled: norm_enabled,
            normalization_gain: norm_gain,
            current_source: self.current_source.clone(),
            was_playing: self.state == PlayerState::Playing,
            original_sample_rate: self.original_sample_rate,
            output_sample_rate: self.output_sample_rate(),
            output_channels: self.output_channels(),
            output_format,
            volume: self.target_volume,
            clipping_protection: self.clipping_protection_enabled,
            token,
            equalizer: Arc::clone(&self.equalizer),
            tempo: Arc::clone(&self.tempo),
        })
    }

    pub fn commit_seeked(
        &mut self,
        token: u64,
        position_secs: f64,
        shared: Arc<Shared>,
        handle: JoinHandle<decoder::DecoderData>,
        processed_stage: decoder::ProcessedStageHandle,
        output: Option<AudioOutput>,
    ) -> Result<bool> {
        if token != self.load_token.load(Ordering::Acquire) {
            shared.stop();
            drop(handle);
            return Ok(false);
        }

        if let Some(out) = output {
            self.output = Some(out);
        }
        let was_paused = self.state == PlayerState::Paused;
        let volume = self.target_volume;
        let clipping_protection = self.clipping_protection_enabled;
        let playback = (|| {
            let output = self.ensure_output()?;
            PlaybackHandle::attach(
                output,
                Arc::clone(&shared),
                volume,
                clipping_protection,
                was_paused,
            )
        })();
        let playback = match playback {
            Ok(playback) => Arc::new(playback),
            Err(error) => {
                processed_stage.cancel();
                shared.stop();
                drop(handle);
                return Err(error);
            }
        };

        self.runtime = Some(PlaybackRuntime::Processed(ProcessedRuntime {
            playback,
            shared,
            decoder_thread: handle,
            stage: processed_stage,
        }));
        self.seek_base = position_secs;

        if was_paused {
            self.state = PlayerState::Paused;
            self.emit(PlayerEvent::StateChanged {
                state: PlayerState::Paused,
            });
        } else {
            self.state = PlayerState::Playing;
            self.emit(PlayerEvent::StateChanged {
                state: PlayerState::Playing,
            });
            self.start_position_timer();
        }

        Ok(true)
    }

    pub fn commit_loaded(
        &mut self,
        token: u64,
        source: &str,
        auto_play: bool,
        loaded: LoadedPlayback,
    ) -> Result<Option<AudioMetadata>> {
        let LoadedPlayback {
            mut metadata,
            decode_handle,
            processed_stage,
            shared,
            output,
            cancel,
        } = loaded;
        if token != self.load_token.load(Ordering::Acquire) {
            if let Some(h) = cancel {
                h.cancel();
            }
            shared.stop();
            drop(decode_handle);
            return Ok(None);
        }

        self.pending_load_handle = cancel;
        self.output = Some(output);

        let volume = self.target_volume;
        let clipping_protection = self.clipping_protection_enabled;
        let playback = (|| {
            let output = self.ensure_output()?;
            PlaybackHandle::attach(
                output,
                Arc::clone(&shared),
                volume,
                clipping_protection,
                !auto_play,
            )
        })();
        let playback = match playback {
            Ok(playback) => Arc::new(playback),
            Err(error) => {
                processed_stage.cancel();
                shared.stop();
                drop(decode_handle);
                return Err(error);
            }
        };

        self.runtime = Some(PlaybackRuntime::Processed(ProcessedRuntime {
            playback,
            shared,
            decoder_thread: decode_handle,
            stage: processed_stage,
        }));
        self.seek_base = 0.0;
        self.current_source = Some(source.to_string());

        self.audio_duration = metadata.duration_secs;
        self.original_sample_rate = metadata.original_sample_rate;
        self.cover_raw = metadata.cover_raw.take();

        if auto_play {
            self.state = PlayerState::Playing;
            self.emit(PlayerEvent::StateChanged {
                state: PlayerState::Playing,
            });
            self.start_position_timer();
        } else {
            self.state = PlayerState::Paused;
            self.emit(PlayerEvent::StateChanged {
                state: PlayerState::Paused,
            });
        }

        Ok(Some(metadata))
    }

    pub fn commit_direct_seeked(
        &mut self,
        token: u64,
        mut playback: DirectPlayback,
    ) -> Result<bool> {
        if token != self.load_token.load(Ordering::Acquire) {
            drop(playback);
            return Ok(false);
        }
        self.output = None;
        self.stop_runtime();
        self.seek_base = playback.seek_base();
        let should_play = self.state == PlayerState::Playing;
        if should_play {
            playback.play()?;
        }
        self.runtime = Some(PlaybackRuntime::Direct(Box::new(playback)));
        if should_play {
            self.start_position_timer();
        }
        Ok(true)
    }

    pub fn commit_direct_loaded(
        &mut self,
        token: u64,
        source: &str,
        auto_play: bool,
        mut metadata: AudioMetadata,
        playback: DirectPlayback,
    ) -> Result<Option<AudioMetadata>> {
        if token != self.load_token.load(Ordering::Acquire) {
            drop(playback);
            return Ok(None);
        }

        self.pending_load_handle = None;
        self.output = None;
        self.stop_runtime();
        self.runtime = Some(PlaybackRuntime::Direct(Box::new(playback)));
        self.seek_base = 0.0;
        self.current_source = Some(source.to_owned());
        self.audio_duration = metadata.duration_secs;
        self.cover_raw = metadata.cover_raw.take();

        if auto_play {
            self.state = PlayerState::Playing;
            self.emit(PlayerEvent::StateChanged {
                state: PlayerState::Playing,
            });
            self.start_position_timer();
        } else {
            self.state = PlayerState::Paused;
            self.emit(PlayerEvent::StateChanged {
                state: PlayerState::Paused,
            });
        }

        Ok(Some(metadata))
    }
}
