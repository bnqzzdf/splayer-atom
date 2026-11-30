use serde_json::Value;
use std::collections::HashMap;

use super::QobuzClient;
use crate::catalog_params::{catalog_id, required_id};
use crate::error::StreamingError;

impl QobuzClient {
    /// 获取 Qobuz 专辑详情与曲目
    pub async fn album_get(
        &self,
        params: &HashMap<String, Value>,
    ) -> Result<Value, StreamingError> {
        let album_id = required_id(catalog_id(params, "album_id"), "album_id")?;

        let mut req_params = HashMap::new();
        req_params.insert("album_id".to_string(), album_id);

        let extra = params
            .get("extra")
            .and_then(Value::as_str)
            .unwrap_or("focus");
        req_params.insert("extra".to_string(), extra.to_string());

        self.request("album/get", req_params, false, false, None)
            .await
    }
}
