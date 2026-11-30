use serde_json::Value;
use std::collections::HashMap;

use super::QobuzClient;
use crate::catalog_params::{catalog_id, required_id, unsigned_param};
use crate::error::StreamingError;

impl QobuzClient {
    /// 获取 Qobuz 歌手详情
    pub async fn artist_get(
        &self,
        params: &HashMap<String, Value>,
    ) -> Result<Value, StreamingError> {
        let artist_id = required_id(catalog_id(params, "artist_id"), "artist_id")?;

        let mut req_params = HashMap::new();
        req_params.insert("artist_id".to_string(), artist_id);
        req_params.insert("extra".to_string(), "albums".to_string());

        self.request("artist/get", req_params, false, false, None)
            .await
    }

    /// 获取 Qobuz 歌手全部发行列表
    pub async fn artist_get_releases_list(
        &self,
        params: &HashMap<String, Value>,
    ) -> Result<Value, StreamingError> {
        let artist_id = catalog_id(params, "artist_id").unwrap_or_default();
        let limit = unsigned_param(params, "limit").unwrap_or(50);
        let offset = unsigned_param(params, "offset").unwrap_or(0);

        let mut req_params = HashMap::new();
        req_params.insert("artist_id".to_string(), artist_id);
        req_params.insert("limit".to_string(), limit.to_string());
        req_params.insert("offset".to_string(), offset.to_string());
        req_params.insert("extra".to_string(), "albums".to_string());

        self.request("artist/getReleasesList", req_params, false, false, None)
            .await
    }
}
