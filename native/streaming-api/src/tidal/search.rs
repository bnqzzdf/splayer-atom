use serde_json::Value;
use std::collections::HashMap;

use super::{page_params, TidalClient};
use crate::error::StreamingError;

impl TidalClient {
    /// 搜索 TIDAL 资源（tracks / albums / artists / playlists）
    pub async fn search(&self, params: &HashMap<String, Value>) -> Result<Value, StreamingError> {
        let query = params
            .get("query")
            .or_else(|| params.get("keyword"))
            .or_else(|| params.get("keywords"))
            .and_then(Value::as_str)
            .unwrap_or("");

        let search_types = params
            .get("types")
            .or_else(|| params.get("type"))
            .and_then(Value::as_str)
            .unwrap_or("TRACKS,ALBUMS,ARTISTS,PLAYLISTS");

        let mut req_params = page_params(params, 20);
        req_params.insert("query".to_string(), query.to_string());
        req_params.insert("types".to_string(), search_types.to_string());

        self.request("search", req_params, true).await
    }
}
