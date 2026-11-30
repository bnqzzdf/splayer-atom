use std::sync::Once;

use napi::bindgen_prelude::Error;
use napi_derive::napi;
use tracing::info;

mod player;
mod scanner;
mod tags;

pub use player::*;
pub use scanner::*;
pub use tags::*;

trait IntoNapiResult<T> {
    fn into_napi(self) -> napi::Result<T>;
}

impl<T> IntoNapiResult<T> for anyhow::Result<T> {
    fn into_napi(self) -> napi::Result<T> {
        self.map_err(|err| {
            let classified = crate::error::AudioEngineError::classify(&err);
            Error::from_reason(format!("[{}] {classified}", classified.code()))
        })
    }
}

#[napi]
pub fn init_logger(log_dir: String, is_dev: bool) {
    static INIT: Once = Once::new();
    INIT.call_once(|| {
        crate::logger::init_logger(&log_dir, is_dev);
        ffmpeg_audio::log::set_log_level(ffmpeg_audio::sys::LogLevel::Fatal);
        info!(log_dir, is_dev, "audio-engine 日志系统已初始化");
    });
}
