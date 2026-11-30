use serde_json::Value;
use std::collections::HashMap;

use super::{page_params, TidalClient};
use crate::error::StreamingError;

impl TidalClient {
    /// 获取 TIDAL 用户收藏内容 (tracks / albums / artists / playlists)
    pub async fn user_get_favorites(
        &self,
        params: &HashMap<String, Value>,
    ) -> Result<Value, StreamingError> {
        let user_id = self
            .user_id
            .as_deref()
            .or_else(|| params.get("userId").and_then(Value::as_str))
            .or_else(|| params.get("user_id").and_then(Value::as_str))
            .ok_or_else(|| StreamingError::Auth("TIDAL user_id not available".into()))?;

        let fav_type = params
            .get("type")
            .and_then(Value::as_str)
            .unwrap_or("tracks");

        let req_params = page_params(params, 50);

        let endpoint = format!("users/{}/favorites/{}", user_id, fav_type);
        self.request(&endpoint, req_params, true).await
    }
}
