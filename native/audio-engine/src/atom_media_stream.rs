use std::path::PathBuf;
use std::sync::{Arc, Mutex};

use audio_engine_core::media_stream::{
    DsfByteStream, MediaByteStream, MediaStreamKind, MediaStreamMeta, PcmByteStream,
};
use napi::bindgen_prelude::*;
use napi_derive::napi;

#[napi(object)]
#[derive(Clone)]
pub struct JsMediaStreamMeta {
    pub kind: String,
    pub sample_rate: u32,
    pub channels: u16,
    pub valid_bits: u32,
    pub storage_bits: u32,
    pub start_offset_ms: f64,
    pub duration_ms: f64,
    pub lossless: bool,
}

impl From<MediaStreamMeta> for JsMediaStreamMeta {
    fn from(value: MediaStreamMeta) -> Self {
        Self {
            kind: match value.kind {
                MediaStreamKind::Pcm => "pcm".to_string(),
                MediaStreamKind::Dsf => "dsf".to_string(),
            },
            sample_rate: value.sample_rate,
            channels: value.channels,
            valid_bits: u32::from(value.valid_bits),
            storage_bits: u32::from(value.storage_bits),
            start_offset_ms: value.start_offset_ms as f64,
            duration_ms: value.duration_ms as f64,
            lossless: value.lossless,
        }
    }
}

fn napi_error(error: impl std::fmt::Display) -> Error {
    Error::from_reason(error.to_string())
}

fn seek_ms_from_f64(value: f64) -> Result<u64> {
    if !value.is_finite() || value < 0.0 {
        return Err(Error::from_reason("seek_ms 无效"));
    }
    Ok(value.floor() as u64)
}

#[napi]
pub struct MediaStreamHandle {
    inner: Arc<Mutex<Option<MediaByteStream>>>,
    meta: JsMediaStreamMeta,
}

impl MediaStreamHandle {
    fn new(stream: MediaByteStream) -> Self {
        let meta = JsMediaStreamMeta::from(stream.meta());
        Self {
            inner: Arc::new(Mutex::new(Some(stream))),
            meta,
        }
    }
}

#[napi]
impl MediaStreamHandle {
    #[napi(getter)]
    pub fn meta(&self) -> JsMediaStreamMeta {
        self.meta.clone()
    }

    #[napi]
    pub async fn read_chunk(&self, max_bytes: u32) -> Result<Option<Buffer>> {
        let shared = Arc::clone(&self.inner);
        let limit = usize::try_from(max_bytes.max(1)).map_err(napi_error)?;
        let chunk = tokio::task::spawn_blocking(move || -> anyhow::Result<Option<Vec<u8>>> {
            let mut guard = shared
                .lock()
                .map_err(|_| anyhow::anyhow!("MediaStreamHandle mutex poisoned"))?;
            let Some(stream) = guard.as_mut() else {
                return Ok(None);
            };
            let bytes = stream.read_chunk(limit)?;
            if bytes.is_empty() {
                *guard = None;
                return Ok(None);
            }
            Ok(Some(bytes))
        })
        .await
        .map_err(napi_error)?
        .map_err(napi_error)?;
        Ok(chunk.map(Buffer::from))
    }

    #[napi]
    pub fn close(&self) {
        if let Ok(mut guard) = self.inner.lock() {
            *guard = None;
        }
    }
}

#[napi]
pub async fn open_pcm_stream(
    path: String,
    seek_ms: f64,
    allow_lossy: bool,
) -> Result<MediaStreamHandle> {
    let seek = seek_ms_from_f64(seek_ms)?;
    let stream = tokio::task::spawn_blocking(move || {
        PcmByteStream::open_file(&PathBuf::from(path), seek, allow_lossy).map(MediaByteStream::Pcm)
    })
    .await
    .map_err(napi_error)?
    .map_err(napi_error)?;
    Ok(MediaStreamHandle::new(stream))
}

#[napi]
pub async fn open_cue_pcm_stream(
    cue_path: String,
    track_num: u32,
    seek_ms: f64,
    allow_lossy: bool,
) -> Result<MediaStreamHandle> {
    let track = u16::try_from(track_num).map_err(napi_error)?;
    let seek = seek_ms_from_f64(seek_ms)?;
    let stream = tokio::task::spawn_blocking(move || {
        PcmByteStream::open_cue(&PathBuf::from(cue_path), track, seek, allow_lossy)
            .map(MediaByteStream::Pcm)
    })
    .await
    .map_err(napi_error)?
    .map_err(napi_error)?;
    Ok(MediaStreamHandle::new(stream))
}

#[napi]
pub async fn open_sacd_dsf_stream(
    iso_path: String,
    track_num: u32,
    seek_ms: f64,
) -> Result<MediaStreamHandle> {
    let track = u16::try_from(track_num).map_err(napi_error)?;
    let seek = seek_ms_from_f64(seek_ms)?;
    let stream = tokio::task::spawn_blocking(move || {
        DsfByteStream::open_sacd(&PathBuf::from(iso_path), track, seek).map(MediaByteStream::Dsf)
    })
    .await
    .map_err(napi_error)?
    .map_err(napi_error)?;
    Ok(MediaStreamHandle::new(stream))
}

#[napi]
pub async fn open_dsd_dsf_stream(path: String, seek_ms: f64) -> Result<MediaStreamHandle> {
    let seek = seek_ms_from_f64(seek_ms)?;
    let stream = tokio::task::spawn_blocking(move || {
        DsfByteStream::open_dsd_file(&PathBuf::from(path), seek).map(MediaByteStream::Dsf)
    })
    .await
    .map_err(napi_error)?
    .map_err(napi_error)?;
    Ok(MediaStreamHandle::new(stream))
}

#[napi]
pub async fn open_cue_dsd_dsf_stream(
    cue_path: String,
    track_num: u32,
    seek_ms: f64,
) -> Result<MediaStreamHandle> {
    let track = u16::try_from(track_num).map_err(napi_error)?;
    let seek = seek_ms_from_f64(seek_ms)?;
    let stream = tokio::task::spawn_blocking(move || {
        DsfByteStream::open_cue_dsd(&PathBuf::from(cue_path), track, seek)
            .map(MediaByteStream::Dsf)
    })
    .await
    .map_err(napi_error)?
    .map_err(napi_error)?;
    Ok(MediaStreamHandle::new(stream))
}
