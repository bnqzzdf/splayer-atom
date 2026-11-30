use std::sync::Arc;
use std::thread::JoinHandle;
#[cfg(feature = "diretta")]
use std::time::{Duration, Instant};

use ffmpeg_audio::HttpCancelHandle;
use napi::bindgen_prelude::*;
use napi::threadsafe_function::ThreadsafeFunctionCallMode;
use napi_derive::napi;
use parking_lot::Mutex;
use tracing::{info, warn};

use crate::direct_runtime::{DirectFormat, DirectPlayback};
use crate::player::{self, AlsaPlaybackMode, InnerPlayer, PlayerEvent, PlayerState, SeekTake};
use crate::{audio_output, decoder, diretta, media_probe};

use super::IntoNapiResult;

enum SeekOutcome {
    Resumed {
        shared: Arc<crate::shared::Shared>,
        handle: JoinHandle<crate::decoder::DecoderData>,
        processed_stage: crate::decoder::ProcessedStageHandle,
    },
    Fallback,
}

const LOAD_SUPERSEDED_REASON: &str = "[Cancelled] load 已被更新的 load 取代";

#[derive(Clone)]
enum DirectLoadTarget {
    Alsa(String),
    Diretta(String),
}

impl DirectLoadTarget {
    fn is_diretta(&self) -> bool {
        matches!(self, Self::Diretta(_))
    }
}

#[cfg(feature = "diretta")]
const DIRECT_START_TIMEOUT: Duration = Duration::from_secs(2);

#[cfg(feature = "diretta")]
const DIRECT_FULL_RECONNECT_STABILIZATION: Duration = Duration::from_millis(800);

#[cfg(feature = "diretta")]
fn wait_for_direct_start(
    playback: &DirectPlayback,
    load_token: &Arc<std::sync::atomic::AtomicU64>,
    token: u64,
) -> anyhow::Result<bool> {
    let deadline = Instant::now() + DIRECT_START_TIMEOUT;
    loop {
        if load_token.load(std::sync::atomic::Ordering::Acquire) != token {
            anyhow::bail!(LOAD_SUPERSEDED_REASON);
        }
        if playback.failed() {
            anyhow::bail!("[Direct] Diretta 音源在首块消费前失败");
        }
        if playback.position() > playback.seek_base() {
            return Ok(true);
        }
        if playback.finished() {
            anyhow::bail!("[Direct] Diretta 音源在首块消费前结束");
        }
        if Instant::now() >= deadline {
            return Ok(false);
        }
        std::thread::sleep(Duration::from_millis(10));
    }
}

#[cfg(feature = "diretta")]
fn open_verified_direct_playback(
    selector: &str,
    source: &str,
    duration_secs: f64,
    auto_play: bool,
    load_token: &Arc<std::sync::atomic::AtomicU64>,
    token: u64,
    cue_start_frame75: Option<u64>,
    cue_end_frame75: Option<u64>,
) -> anyhow::Result<DirectPlayback> {
    let mut playback = DirectPlayback::open_local(
        selector,
        source,
        duration_secs,
        0.0,
        auto_play,
        cue_start_frame75,
        cue_end_frame75,
    )?;
    if !auto_play {
        return Ok(playback);
    }
    match wait_for_direct_start(&playback, load_token, token) {
        Ok(true) => Ok(playback),
        Ok(false) => {
            let _ = playback.pause();
            drop(playback);
            anyhow::bail!("[Device] Diretta 连接未开始消费音频");
        }
        Err(error) => {
            let _ = playback.pause();
            drop(playback);
            Err(error)
        }
    }
}

fn open_direct_playback(
    target: &DirectLoadTarget,
    source: &str,
    duration_secs: f64,
    auto_play: bool,
    load_token: &Arc<std::sync::atomic::AtomicU64>,
    token: u64,
    cue_start_frame75: Option<u64>,
    cue_end_frame75: Option<u64>,
) -> anyhow::Result<DirectPlayback> {
    match target {
        DirectLoadTarget::Alsa(selector) => DirectPlayback::open_alsa_local(
            selector,
            source,
            duration_secs,
            0.0,
            auto_play,
            cue_start_frame75,
            cue_end_frame75,
        ),
        DirectLoadTarget::Diretta(selector) => {
            #[cfg(feature = "diretta")]
            {
                open_verified_direct_playback(
                    selector,
                    source,
                    duration_secs,
                    auto_play,
                    load_token,
                    token,
                    cue_start_frame75,
                    cue_end_frame75,
                )
            }
            #[cfg(not(feature = "diretta"))]
            {
                let _ = (
                    selector,
                    source,
                    duration_secs,
                    auto_play,
                    load_token,
                    token,
                    cue_start_frame75,
                    cue_end_frame75,
                );
                anyhow::bail!("[Direct] 当前 audio-engine 未编译 Diretta Host SDK 支持")
            }
        }
    }
}

fn is_cancelled_napi_error(error: &Error) -> bool {
    error.reason.starts_with("[Cancelled]")
}

#[napi(object)]
pub struct JsExternalLyric {
    pub format: String,
    pub path: String,
}

#[napi(object)]
pub struct JsMusicMetadata {
    pub title: Option<String>,
    pub artist: Option<String>,
    pub album: Option<String>,
    pub comment: Option<String>,
    pub duration: f64,
    pub sample_rate: u32,
    pub channels: u32,
    pub original_sample_rate: u32,
    pub bits_per_sample: u32,
    pub bit_rate: i64,
    pub codec: String,
    pub embedded_lyric: Option<String>,
    pub external_lyrics: Vec<JsExternalLyric>,
    pub cover: Option<String>,
}

#[napi(object)]
pub struct JsAudioDevice {
    pub id: String,
    pub name: String,
    pub interface_name: Option<String>,
    pub is_default: bool,
}

#[napi(object)]
#[derive(Default)]
pub struct JsPlayerEvent {
    #[napi(js_name = "type")]
    pub event_type: String,
    pub state: Option<String>,
    pub position: Option<f64>,
    pub duration: Option<f64>,
    pub generation: Option<u32>,
}

#[napi(object)]
pub struct JsPlayerStatus {
    pub state: String,
    pub position: f64,
    pub duration: f64,
    pub volume: f64,
    pub is_finished: bool,
    pub output_path: Option<String>,
}

fn state_to_str(state: PlayerState) -> &'static str {
    match state {
        PlayerState::Idle => "idle",
        PlayerState::Playing => "playing",
        PlayerState::Paused => "paused",
        PlayerState::Stopped => "stopped",
    }
}

#[napi]
pub struct AudioPlayer {
    inner: Arc<Mutex<InnerPlayer>>,
}

#[napi]
impl AudioPlayer {
    #[napi(constructor)]
    pub fn new() -> Result<Self> {
        let inner = InnerPlayer::new().into_napi()?;
        info!("AudioPlayer 实例已创建");
        Ok(Self {
            inner: Arc::new(Mutex::new(inner)),
        })
    }

    #[napi]
    pub fn set_cover_cache_dir(&self, dir: String) {
        self.inner.lock().set_cover_cache_dir(dir);
    }

    #[napi(ts_args_type = "callback: (event: JsPlayerEvent) => void")]
    pub fn on_event(&self, callback: Function<JsPlayerEvent, ()>) -> Result<()> {
        let tsfn = callback
            .build_threadsafe_function()
            .weak::<true>()
            .build()?;

        let emitter: player::EventEmitter = Arc::new(move |event: PlayerEvent| {
            let js_event = match event {
                PlayerEvent::StateChanged { state } => JsPlayerEvent {
                    event_type: "stateChanged".into(),
                    state: Some(state_to_str(state).into()),
                    ..Default::default()
                },
                PlayerEvent::Ended => JsPlayerEvent {
                    event_type: "ended".into(),
                    ..Default::default()
                },
                PlayerEvent::DirectTrackBoundary {
                    duration,
                    generation,
                } => JsPlayerEvent {
                    event_type: "directTrackBoundary".into(),
                    duration: Some(duration),
                    generation: Some(u32::try_from(generation).unwrap_or(u32::MAX)),
                    ..Default::default()
                },
                PlayerEvent::ProcessedTrackBoundary {
                    duration,
                    generation,
                } => JsPlayerEvent {
                    event_type: "processedTrackBoundary".into(),
                    duration: Some(duration),
                    generation: u32::try_from(generation).ok(),
                    ..Default::default()
                },
                PlayerEvent::SourceError => JsPlayerEvent {
                    event_type: "sourceError".into(),
                    ..Default::default()
                },
                PlayerEvent::Position { position, duration } => JsPlayerEvent {
                    event_type: "position".into(),
                    position: Some(position),
                    duration: Some(duration),
                    ..Default::default()
                },
                PlayerEvent::OutputStalled => JsPlayerEvent {
                    event_type: "outputStalled".into(),
                    ..Default::default()
                },
                PlayerEvent::OutputFailed => JsPlayerEvent {
                    event_type: "outputFailed".into(),
                    ..Default::default()
                },
            };
            tsfn.call(js_event, ThreadsafeFunctionCallMode::NonBlocking);
        });

        self.inner.lock().set_event_callback(emitter);
        Ok(())
    }

    #[napi]
    pub async fn load(
        &self,
        source: String,
        #[napi(ts_arg_type = "boolean")] auto_play: Option<bool>,
        #[napi(ts_arg_type = "number")] cue_start_frame75: Option<u32>,
        #[napi(ts_arg_type = "number")] cue_end_frame75: Option<u32>,
    ) -> Result<JsMusicMetadata> {
        use crate::shared::Shared;

        let auto_play = auto_play.unwrap_or(true);
        info!(source = %source, auto_play, "加载音频源");

        let handle = HttpCancelHandle::new();
        let (
            old_threads,
            token,
            load_token,
            cover_dir,
            normalization_enabled,
            volume,
            clipping_protection,
            device_id,
            direct_target,
            output_generation,
            failure_callback,
            equalizer,
            tempo,
        ) = {
            let mut player = self.inner.lock();
            let device_id = player.selected_device().map(String::from);
            let alsa_processed = player.alsa_playback_mode() == AlsaPlaybackMode::Processed
                && device_id
                    .as_deref()
                    .is_some_and(|value| crate::alsa::device::AlsaHwEndpoint::parse(value).is_ok());
            if alsa_processed && crate::direct_runtime::is_native_dsd_source(&source) {
                return Err(Error::from_reason(
                    "[Mode] Native DSD requires ALSA direct mode".to_string(),
                ));
            }
            let direct_target = device_id.as_deref().and_then(|value| {
                if diretta::selector_target(value).is_some() {
                    Some(DirectLoadTarget::Diretta(value.to_owned()))
                } else if player.alsa_direct_selected() {
                    Some(DirectLoadTarget::Alsa(value.to_owned()))
                } else {
                    None
                }
            });
            if direct_target
                .as_ref()
                .is_some_and(DirectLoadTarget::is_diretta)
            {
                #[cfg(not(feature = "diretta"))]
                return Err(Error::from_reason(
                    "[Direct] 当前 audio-engine 未编译 Diretta Host SDK 支持".to_string(),
                ));
            }
            let (old_threads, token) = player.take_for_async_load(handle.clone());
            let output_generation = player.reserve_output_generation();
            let failure_callback = player.make_failure_callback(output_generation);
            (
                old_threads,
                token,
                player.load_token_handle(),
                player.cover_cache_dir().map(String::from),
                player.is_normalization_enabled(),
                player.volume(),
                player.clipping_protection_enabled(),
                device_id,
                direct_target,
                output_generation,
                failure_callback,
                player.equalizer_handle(),
                player.tempo_handle(),
            )
        };

        if let Some(target) = direct_target {
            let source_for_direct = source.clone();
            let load_token_for_direct = Arc::clone(&load_token);
            let cue_start_frame75 = cue_start_frame75.map(u64::from);
            let cue_end_frame75 = cue_end_frame75.map(u64::from);
            let result = tokio::task::spawn_blocking(move || {
                let replacing_diretta_playback = target.is_diretta()
                    && old_threads
                        .direct_playback
                        .as_ref()
                        .is_some_and(DirectPlayback::is_diretta);
                if let Some(h) = old_threads.join_aux() {
                    let _ = h.join();
                }
                #[cfg(feature = "diretta")]
                if replacing_diretta_playback {
                    std::thread::sleep(DIRECT_FULL_RECONNECT_STABILIZATION);
                }
                #[cfg(not(feature = "diretta"))]
                let _ = replacing_diretta_playback;
                if source_for_direct.starts_with("http://")
                    || source_for_direct.starts_with("https://")
                {
                    anyhow::bail!("[Direct] 当前 Direct Lifecycle Gate 仅支持本地 seekable 音源");
                }
                let mut metadata =
                    media_probe::probe_metadata(&source_for_direct, cover_dir.as_deref(), handle)?;
                if load_token_for_direct.load(std::sync::atomic::Ordering::Acquire) != token {
                    anyhow::bail!(LOAD_SUPERSEDED_REASON);
                }
                let playback = open_direct_playback(
                    &target,
                    &source_for_direct,
                    metadata.duration_secs,
                    auto_play,
                    &load_token_for_direct,
                    token,
                    cue_start_frame75,
                    cue_end_frame75,
                )?;
                match playback.format() {
                    DirectFormat::Pcm(format) => {
                        metadata.sample_rate = format.sample_rate;
                        metadata.original_sample_rate = format.sample_rate;
                        metadata.channels = format.channels;
                        metadata.bits_per_sample = u32::from(format.valid_bits);
                    }
                    DirectFormat::Dsd(format) => {
                        metadata.sample_rate = format.bit_rate;
                        metadata.original_sample_rate = format.bit_rate;
                        metadata.channels = format.channels;
                        metadata.bits_per_sample = 1;
                    }
                }
                metadata.duration_secs = playback.duration();
                if load_token_for_direct.load(std::sync::atomic::Ordering::Acquire) != token {
                    anyhow::bail!(LOAD_SUPERSEDED_REASON);
                }
                Ok::<_, anyhow::Error>((metadata, playback))
            })
            .await
            .map_err(|e| Error::from_reason(format!("direct load task join error: {e}")))?;

            let (metadata, playback) = match result {
                Ok(value) => value,
                Err(error) => {
                    let mut player = self.inner.lock();
                    if !player.is_load_token_current(token) {
                        return Err(Error::from_reason(LOAD_SUPERSEDED_REASON));
                    }
                    player.stop();
                    return Err(error).into_napi();
                }
            };

            let returned_meta = {
                let mut player = self.inner.lock();
                player
                    .commit_direct_loaded(token, &source, auto_play, metadata, playback)
                    .into_napi()?
            };
            return match returned_meta {
                Some(meta) => Ok(Self::meta_to_js(meta)),
                None => Err(Error::from_reason(LOAD_SUPERSEDED_REASON)),
            };
        }

        let source_for_decoder = source.clone();

        let result = tokio::task::spawn_blocking(move || {
            if let Some(h) = old_threads.join_aux() {
                let _ = h.join();
            }
            let prepared =
                decoder::prepare_decode(&source_for_decoder, cover_dir.as_deref(), handle)?;
            if load_token.load(std::sync::atomic::Ordering::Acquire) != token {
                anyhow::bail!(LOAD_SUPERSEDED_REASON);
            }
            let output = audio_output::AudioOutput::new(
                device_id.as_deref(),
                Some(prepared.original_sample_rate()),
                Some(prepared.original_channels()),
                output_generation,
                failure_callback,
            )?;
            let shared = Shared::new(output.sample_rate(), output.channels());
            shared.configure_processed_output(output.format(), volume, clipping_protection);
            shared.set_normalization_enabled(normalization_enabled);
            equalizer
                .lock()
                .set_output_format(output.sample_rate(), output.channels());
            equalizer.lock().reset_state();
            tempo
                .lock()
                .set_output_format(output.sample_rate(), output.channels());
            tempo.lock().reset();
            let (metadata, decode_handle, cancel, processed_stage) =
                decoder::start_prepared_decode(prepared, Arc::clone(&shared), equalizer, tempo)?;
            Ok::<_, anyhow::Error>((
                metadata,
                decode_handle,
                processed_stage,
                shared,
                output,
                cancel,
            ))
        })
        .await
        .map_err(|e| Error::from_reason(format!("load task join error: {e}")))?;

        let (metadata, decode_handle, processed_stage, shared, output, cancel) = match result {
            Ok(result) => result,
            Err(error) => {
                let mut player = self.inner.lock();
                if !player.is_load_token_current(token) {
                    return Err(Error::from_reason(LOAD_SUPERSEDED_REASON));
                }
                player.clear_pending_load(token);
                return Err(error).into_napi();
            }
        };

        let returned_meta = {
            let mut player = self.inner.lock();
            player
                .commit_loaded(
                    token,
                    &source,
                    auto_play,
                    crate::player::LoadedPlayback {
                        metadata,
                        decode_handle,
                        processed_stage,
                        shared,
                        output,
                        cancel,
                    },
                )
                .into_napi()?
        };

        match returned_meta {
            Some(meta) => Ok(Self::meta_to_js(meta)),
            None => Err(Error::from_reason(LOAD_SUPERSEDED_REASON)),
        }
    }

    fn meta_to_js(meta: crate::metadata::AudioMetadata) -> JsMusicMetadata {
        JsMusicMetadata {
            title: meta.title,
            artist: meta.artist,
            album: meta.album,
            comment: meta.comment,
            duration: meta.duration_secs,
            sample_rate: meta.sample_rate,
            channels: meta.channels as u32,
            original_sample_rate: meta.original_sample_rate,
            bits_per_sample: meta.bits_per_sample,
            bit_rate: meta.bit_rate,
            codec: meta.codec,
            embedded_lyric: meta.embedded_lyric,
            external_lyrics: meta
                .external_lyrics
                .into_iter()
                .map(|l| JsExternalLyric {
                    format: l.format,
                    path: l.path,
                })
                .collect(),
            cover: meta.cover,
        }
    }

    #[napi]
    pub async fn play(&self) -> Result<()> {
        let (revival_source, position) = {
            let mut player = self.inner.lock();
            let pos = player.position();
            let src = player.play().into_napi()?;
            (src, pos)
        };
        if let Some(source) = revival_source {
            let is_remote = source.starts_with("http://") || source.starts_with("https://");
            if let Err(e) = self.load(source, Some(true), None, None).await {
                if is_cancelled_napi_error(&e) {
                    return Ok(());
                }
                if is_remote {
                    self.inner.lock().emit_source_error();
                    return Ok(());
                }
                return Err(e);
            }
            if position > 0.0 {
                let _ = self.seek(position).await;
            }
        }
        Ok(())
    }

    #[napi]
    pub fn pause(&self) -> Result<()> {
        self.inner.lock().pause().into_napi()
    }

    #[napi]
    pub fn mark_output_unavailable(&self) {
        self.inner.lock().enter_paused_for_recovery();
    }

    #[napi]
    pub fn pause_immediately(&self) -> Result<()> {
        self.inner.lock().pause_immediately().into_napi()
    }

    #[napi]
    pub fn stop(&self) {
        self.inner.lock().stop();
    }

    #[napi]
    pub async fn seek(&self, position: f64) -> Result<()> {
        use crate::shared::Shared;

        let direct_take = {
            let mut player = self.inner.lock();
            player.take_for_async_direct_seek().into_napi()?
        };
        if let Some(take) = direct_take {
            let token = take.token;
            let (playback, seek_result) = tokio::task::spawn_blocking(move || {
                let mut playback = take.playback;
                let result = playback.seek_while_paused(position);
                (playback, result)
            })
            .await
            .map_err(|e| Error::from_reason(format!("direct seek task join error: {e}")))?;

            let mut player = self.inner.lock();
            if !player.is_load_token_current(token) {
                drop(player);
                drop(playback);
                return Ok(());
            }
            if let Err(error) = seek_result {
                player.enter_paused_for_recovery();
                drop(player);
                drop(playback);
                return Err(error).into_napi();
            }
            let committed = player.commit_direct_seeked(token, playback).into_napi()?;
            if !committed {
                info!(
                    position,
                    "Direct seek 已被更新的 load/seek/stop 取代，丢弃结果"
                );
            }
            return Ok(());
        }

        let take = {
            let mut player = self.inner.lock();
            player.take_for_async_seek()
        };
        let Some(take) = take else {
            return Ok(());
        };

        let SeekTake {
            old_threads,
            normalization_enabled,
            normalization_gain,
            current_source,
            was_playing,
            original_sample_rate: _,
            output_sample_rate,
            output_channels,
            output_format,
            volume,
            clipping_protection,
            token,
            equalizer,
            tempo,
        } = take;

        let outcome: SeekOutcome = tokio::task::spawn_blocking(move || {
            let decoder_data = old_threads.join_aux().and_then(|h| h.join().ok());
            let mut decoder_data = match decoder_data {
                Some(d) => d,
                None => return SeekOutcome::Fallback,
            };
            if !decoder_data.seek(position) {
                return SeekOutcome::Fallback;
            }
            let shared = Shared::new(output_sample_rate, output_channels);
            shared.configure_processed_output(output_format, volume, clipping_protection);
            shared.set_normalization_enabled(normalization_enabled);
            shared.set_normalization_gain(normalization_gain);
            equalizer
                .lock()
                .set_output_format(output_sample_rate, output_channels);
            equalizer.lock().reset_state();
            tempo
                .lock()
                .set_output_format(output_sample_rate, output_channels);
            tempo.lock().reset();
            let (handle, processed_stage) =
                match decoder::resume_decode(decoder_data, Arc::clone(&shared), equalizer, tempo) {
                    Ok(result) => result,
                    Err(err) => {
                        warn!(error = %err, "seek 后启动解码线程失败，回退到重新加载");
                        return SeekOutcome::Fallback;
                    }
                };
            SeekOutcome::Resumed {
                shared,
                handle,
                processed_stage,
            }
        })
        .await
        .map_err(|e| Error::from_reason(format!("seek task join error: {e}")))?;

        match outcome {
            SeekOutcome::Resumed {
                shared,
                handle,
                processed_stage,
            } => {
                let mut player = self.inner.lock();
                let committed = player
                    .commit_seeked(token, position, shared, handle, processed_stage, None)
                    .into_napi()?;
                if !committed {
                    info!(position, "seek 已被更新的 load/seek/stop 取代，丢弃结果");
                }
                Ok(())
            }
            SeekOutcome::Fallback => {
                if !self.inner.lock().is_load_token_current(token) {
                    info!(position, "seek 失败且已被取代，跳过回退重载");
                    return Ok(());
                }
                if let Some(src) = current_source {
                    let is_remote = src.starts_with("http://") || src.starts_with("https://");
                    if let Err(e) = self.load(src, Some(was_playing), None, None).await {
                        if is_cancelled_napi_error(&e) {
                            return Ok(());
                        }
                        if is_remote {
                            self.inner.lock().emit_source_error();
                            return Ok(());
                        }
                        return Err(e);
                    }
                    Ok(())
                } else {
                    Err(Error::from_reason("seek 失败且无 current_source"))
                }
            }
        }
    }

    #[napi]
    pub async fn probe_metadata(&self, source: String) -> Result<JsMusicMetadata> {
        let cover_dir = self.inner.lock().cover_cache_dir().map(String::from);
        let metadata = tokio::task::spawn_blocking(move || {
            media_probe::probe_metadata(&source, cover_dir.as_deref(), HttpCancelHandle::new())
        })
        .await
        .map_err(|error| Error::from_reason(format!("metadata probe task join error: {error}")))?
        .into_napi()?;
        Ok(Self::meta_to_js(metadata))
    }

    #[napi]
    pub async fn stage_direct_next(
        &self,
        source: String,
        duration_secs: f64,
        generation: u32,
        #[napi(ts_arg_type = "number")] cue_start_frame75: Option<u32>,
        #[napi(ts_arg_type = "number")] cue_end_frame75: Option<u32>,
    ) -> Result<bool> {
        let Some(handle) = self.inner.lock().direct_stage_handle() else {
            return Ok(false);
        };
        let staged = tokio::task::spawn_blocking(move || {
            handle.stage_local(
                &source,
                duration_secs,
                u64::from(generation),
                cue_start_frame75.map(u64::from),
                cue_end_frame75.map(u64::from),
            )
        })
        .await
        .map_err(|error| {
            Error::from_reason(format!("direct gapless stage task join error: {error}"))
        })?
        .into_napi()?;
        Ok(staged)
    }

    #[napi]
    pub fn cancel_direct_next(&self) {
        if let Some(handle) = self.inner.lock().direct_stage_handle() {
            handle.cancel();
        }
    }

    #[napi]
    pub async fn stage_processed_next(
        &self,
        source: String,
        generation: u32,
    ) -> Result<Option<JsMusicMetadata>> {
        let (stage_handle, epoch, target_rate, target_channels, cover_dir) = {
            let player = self.inner.lock();
            if !player.processed_gapless_staging_allowed() {
                return Ok(None);
            }
            let Some(stage_handle) = player.processed_stage_handle() else {
                return Ok(None);
            };
            let epoch = stage_handle.begin_stage();
            (
                stage_handle,
                epoch,
                player.output_sample_rate(),
                player.output_channels(),
                player.cover_cache_dir().map(String::from),
            )
        };

        let source_for_stage = source.clone();
        let staged = tokio::task::spawn_blocking(move || {
            decoder::prepare_processed_stage(
                &source_for_stage,
                cover_dir.as_deref(),
                HttpCancelHandle::new(),
                target_rate,
                target_channels,
                u64::from(generation),
            )
        })
        .await
        .map_err(|error| {
            Error::from_reason(format!("processed gapless stage task join error: {error}"))
        })?
        .into_napi()?;
        let metadata = staged.metadata();
        if !stage_handle.stage_if_current(epoch, staged) {
            return Ok(None);
        }
        Ok(Some(Self::meta_to_js(metadata)))
    }

    #[napi]
    pub fn cancel_processed_next(&self) {
        if let Some(handle) = self.inner.lock().processed_stage_handle() {
            handle.cancel();
        }
    }

    #[napi]
    pub fn commit_processed_gapless_boundary(
        &self,
        source: String,
        duration_secs: f64,
    ) -> Result<()> {
        self.inner
            .lock()
            .commit_processed_gapless_boundary(&source, duration_secs)
            .into_napi()
    }

    #[napi]
    pub fn commit_direct_gapless_boundary(
        &self,
        source: String,
        duration_secs: f64,
        #[napi(ts_arg_type = "number")] cue_start_frame75: Option<u32>,
        #[napi(ts_arg_type = "number")] cue_end_frame75: Option<u32>,
    ) -> Result<()> {
        self.inner
            .lock()
            .commit_direct_gapless_boundary(
                &source,
                duration_secs,
                cue_start_frame75.map(u64::from),
                cue_end_frame75.map(u64::from),
            )
            .into_napi()
    }

    #[napi]
    pub fn set_volume(&self, volume: f64) -> Result<()> {
        self.inner.lock().set_volume(volume as f32).into_napi()
    }

    #[napi]
    pub fn get_volume(&self) -> f64 {
        self.inner.lock().volume() as f64
    }

    #[napi]
    pub fn set_fade_duration(&self, duration_ms: f64) -> Result<()> {
        self.inner
            .lock()
            .set_fade_duration(duration_ms as u64)
            .into_napi()
    }

    #[napi]
    pub fn get_fade_duration(&self) -> f64 {
        self.inner.lock().fade_duration() as f64
    }

    #[napi]
    pub fn get_position(&self) -> f64 {
        self.inner.lock().position()
    }

    #[napi]
    pub fn get_status(&self) -> JsPlayerStatus {
        let player = self.inner.lock();
        JsPlayerStatus {
            state: state_to_str(player.state()).to_string(),
            position: player.position(),
            duration: player.duration(),
            volume: player.volume() as f64,
            is_finished: player.is_finished(),
            output_path: player.output_path().map(String::from),
        }
    }

    #[napi]
    pub fn set_normalization_enabled(&self, enabled: bool) -> Result<()> {
        self.inner
            .lock()
            .set_normalization_enabled(enabled)
            .into_napi()
    }

    #[napi]
    pub fn set_clipping_protection_enabled(&self, enabled: bool) -> Result<()> {
        self.inner
            .lock()
            .set_clipping_protection_enabled(enabled)
            .into_napi()
    }

    #[napi]
    pub fn set_equalizer_enabled(&self, enabled: bool) -> Result<()> {
        self.inner.lock().set_equalizer_enabled(enabled).into_napi()
    }

    #[napi]
    pub fn set_equalizer_bands(&self, gains_db: Vec<f64>) -> Result<()> {
        let bands: Vec<f32> = gains_db.into_iter().map(|v| v as f32).collect();
        self.inner.lock().set_equalizer_bands(&bands).into_napi()
    }

    #[napi]
    pub fn set_preamp_gain(&self, preamp_db: f64) -> Result<()> {
        self.inner
            .lock()
            .set_preamp_gain(preamp_db as f32)
            .into_napi()
    }

    #[napi]
    pub fn get_cover_raw(&self) -> Option<napi::bindgen_prelude::Buffer> {
        let player = self.inner.lock();
        let data = player.cover_raw()?;
        Some(data.to_vec().into())
    }

    #[napi]
    pub fn get_output_devices(&self) -> Vec<JsAudioDevice> {
        audio_output::list_output_devices()
            .into_iter()
            .map(|(id, name, is_default)| JsAudioDevice {
                id,
                name,
                interface_name: None,
                is_default,
            })
            .collect()
    }

    #[napi]
    pub async fn scan_diretta_devices(&self) -> Result<Vec<JsAudioDevice>> {
        let devices = tokio::task::spawn_blocking(diretta::scan_devices)
            .await
            .map_err(|error| {
                Error::from_reason(format!("Diretta device scan task join error: {error}"))
            })?
            .into_napi()?;
        Ok(devices
            .into_iter()
            .map(|device| JsAudioDevice {
                id: device.id,
                name: device.name,
                interface_name: device.interface_name,
                is_default: false,
            })
            .collect())
    }

    #[napi]
    pub async fn set_output_device(&self, device_id: Option<String>) -> Result<()> {
        #[cfg(not(feature = "diretta"))]
        let new_is_diretta = device_id
            .as_deref()
            .and_then(diretta::selector_target)
            .is_some();
        #[cfg(not(feature = "diretta"))]
        if new_is_diretta {
            return Err(Error::from_reason(
                "[Direct] 当前 audio-engine 未编译 Diretta Host SDK 支持".to_string(),
            ));
        }

        let mut player = self.inner.lock();
        if player.selected_device() == device_id.as_deref() {
            return Ok(());
        }
        player.set_output_device(device_id).into_napi()
    }

    #[napi]
    pub fn get_selected_device_name(&self) -> Option<String> {
        self.inner.lock().selected_device().map(String::from)
    }

    #[napi]
    pub fn set_alsa_playback_mode(&self, mode: String) -> Result<()> {
        let mode = AlsaPlaybackMode::parse(&mode).into_napi()?;
        self.inner.lock().set_alsa_playback_mode(mode).into_napi()
    }

    #[napi]
    pub fn get_alsa_playback_mode(&self) -> String {
        self.inner.lock().alsa_playback_mode().as_str().to_owned()
    }

    #[napi]
    pub fn set_speed(&self, speed: f64) -> Result<()> {
        self.inner.lock().set_speed(speed as f32).into_napi()
    }

    #[napi]
    pub fn set_pitch(&self, semitones: i32) -> Result<()> {
        self.inner
            .lock()
            .set_pitch(semitones.clamp(-12, 12) as i8)
            .into_napi()
    }

    #[napi]
    pub fn set_pitch_sync(&self, sync: bool) -> Result<()> {
        self.inner.lock().set_pitch_sync(sync).into_napi()
    }

    #[napi]
    pub fn get_speed(&self) -> f64 {
        self.inner.lock().speed() as f64
    }
}
