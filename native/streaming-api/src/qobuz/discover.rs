
use serde_json::Value;
use std::collections::HashMap;

use super::QobuzClient;
use crate::error::StreamingError;

impl QobuzClient {
    pub async fn discover_index(
        &self,
        params: &HashMap<String, Value>,
    ) -> Result<Value, StreamingError> {
        let req_params = discover_params(params);
        self.request("discover/index", req_params, false, true, None)
            .await
    }

    pub async fn genre_list(
        &self,
        params: &HashMap<String, Value>,
    ) -> Result<Value, StreamingError> {
        let mut req_params = HashMap::new();

        if let Some(parent_id) = params
            .get("parent_id")
            .or_else(|| params.get("parentId"))
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|value| !value.is_empty())
        {
            req_params.insert("parent_id".to_string(), parent_id.to_string());
        }

        if let Some(locale) = params
            .get("locale")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|value| !value.is_empty())
        {
            req_params.insert("locale".to_string(), locale.to_string());
        }

        self.request("genre/list", req_params, false, true, None)
            .await
    }

    pub async fn discover_section(
        &self,
        params: &HashMap<String, Value>,
    ) -> Result<Value, StreamingError> {
        let section = params
            .get("section")
            .and_then(Value::as_str)
            .map(str::trim)
            .unwrap_or("");

        const ALLOWED: [&str; 7] = [
            "newReleases",
            "playlists",
            "mostStreamed",
            "albumOfTheWeek",
            "pressAward",
            "qobuzissims",
            "idealDiscography",
        ];

        if !ALLOWED.contains(&section) {
            return Err(StreamingError::InvalidParam(format!(
                "Unsupported Qobuz discover section: {section}",
            )));
        }

        let req_params = discover_params(params);
        let endpoint = format!("discover/{section}");
        self.request(&endpoint, req_params, false, true, None).await
    }
}

fn discover_params(params: &HashMap<String, Value>) -> HashMap<String, String> {
    let mut req_params = HashMap::new();

    if let Some(genre_id) = params
        .get("genre_id")
        .or_else(|| params.get("genreId"))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        req_params.insert("genre_id".to_string(), genre_id.to_string());
    }

    for key in ["limit", "offset"] {
        if let Some(value) = params.get(key).and_then(Value::as_u64) {
            req_params.insert(key.to_string(), value.to_string());
        }
    }
    req_params
}
