use std::collections::HashMap;

use serde_json::Value;

use crate::error::StreamingError;

pub(crate) fn catalog_id(params: &HashMap<String, Value>, key: &str) -> Option<String> {
    let value = params.get(key).or_else(|| params.get("id"))?;
    value
        .as_str()
        .map(str::to_owned)
        .or_else(|| value.as_u64().map(|id| id.to_string()))
}

pub(crate) fn required_id(id: Option<String>, key: &str) -> Result<String, StreamingError> {
    id.filter(|id| !id.is_empty())
        .ok_or_else(|| StreamingError::InvalidParam(format!("Missing {key}")))
}

pub(crate) fn unsigned_param(params: &HashMap<String, Value>, key: &str) -> Option<u64> {
    let value = params.get(key)?;
    value
        .as_u64()
        .or_else(|| value.as_str().and_then(|number| number.parse().ok()))
}
