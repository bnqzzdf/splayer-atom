
pub mod error;
pub mod provider;
pub mod qobuz;
pub mod tidal;

mod catalog_params;
mod napi;

pub use error::StreamingError;
pub use provider::call_provider;
pub use qobuz::QobuzClient;
pub use tidal::TidalClient;
