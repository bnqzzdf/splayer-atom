use serde_json::Value;
use std::collections::HashMap;

use super::QobuzClient;
use crate::catalog_params::{catalog_id, required_id};
use crate::error::StreamingError;

impl QobuzClient {
    /// 获取 Qobuz 歌单详情及歌曲
    pub async fn playlist_get(
        &self,
        params: &HashMap<String, Value>,
    ) -> Result<Value, StreamingError> {
        let playlist_id = required_id(catalog_id(params, "playlist_id"), "playlist_id")?;

        let mut req_params = HashMap::new();
        req_params.insert("playlist_id".to_string(), playlist_id);
        req_params.insert("extra".to_string(), "tracks".to_string());

        self.request("playlist/get", req_params, false, false, None)
            .await
    }
}
