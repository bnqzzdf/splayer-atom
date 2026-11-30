pub mod album;
pub mod artist;
pub mod auth;
pub mod auth_oauth;
pub mod config;
pub mod credentials;
pub mod discover;
pub mod playlist;
pub mod search;
pub mod song_url;
pub mod user;

use std::collections::HashMap;
use std::sync::OnceLock;
use std::time::{SystemTime, UNIX_EPOCH};

use serde_json::Value;

use crate::error::StreamingError;
use config::{QOBUZ_API_BASE, QOBUZ_FIREFOX_UA};
use credentials::{get_credentials, get_working_secret};

static QOBUZ_HTTP: OnceLock<reqwest::Client> = OnceLock::new();

fn shared_http_client() -> &'static reqwest::Client {
    QOBUZ_HTTP.get_or_init(|| {
        let mut builder = reqwest::Client::builder()
            .timeout(std::time::Duration::from_secs(30))
            .user_agent(QOBUZ_FIREFOX_UA);

        if let Ok(proxy_url) = std::env::var("QOBUZ_PROXY") {
            if !proxy_url.is_empty() {
                if let Ok(p) = reqwest::Proxy::all(&proxy_url) {
                    builder = builder.proxy(p);
                }
            }
        }
        if let Ok(ip) = std::env::var("QOBUZ_RESOLVE_IP") {
            if let Ok(addr) = format!("{}:443", ip.trim()).parse() {
                builder = builder.resolve("www.qobuz.com", addr);
            }
        }

        builder.build().unwrap_or_default()
    })
}

pub struct QobuzClient {
    http: reqwest::Client,
    pub user_auth_token: Option<String>,
    pub user_id: Option<String>,
}

impl QobuzClient {
    pub fn new(user_auth_token: Option<String>, user_id: Option<String>) -> Self {
        Self {
            http: shared_http_client().clone(),
            user_auth_token,
            user_id,
        }
    }

    pub fn build_signature(
        method: &str,
        action: &str,
        params: &HashMap<String, String>,
        ts: u64,
        secret: &str,
    ) -> String {
        let mut keys: Vec<&String> = params.keys().collect();
        keys.sort();
        let mut param_str = String::new();
        for k in keys {
            if let Some(v) = params.get(k) {
                param_str.push_str(k);
                param_str.push_str(v);
            }
        }
        let raw = format!("{method}{action}{param_str}{ts}{secret}");
        format!("{:x}", md5::compute(raw.as_bytes()))
    }

    pub async fn request(
        &self,
        endpoint: &str,
        params: HashMap<String, String>,
        signed: bool,
        auth_required: bool,
        custom_secret: Option<String>,
    ) -> Result<Value, StreamingError> {
        let creds = get_credentials(&self.http, false).await?;

        if auth_required && self.user_auth_token.is_none() {
            return Err(StreamingError::Auth("Qobuz is not logged in".into()));
        }

        let mut query = params.clone();

        if signed {
            let ts = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map(|d| d.as_secs())
                .unwrap_or(0);
            let secret_str = match custom_secret {
                Some(s) => s,
                None => match get_working_secret().await {
                    Some(ws) => ws,
                    None => creds.secret.clone(),
                },
            };

            let parts: Vec<&str> = endpoint.split('/').collect();
            let method = parts.first().copied().unwrap_or("");
            let action = parts.get(1).copied().unwrap_or("");

            let sig = Self::build_signature(method, action, &query, ts, &secret_str);
            query.insert("request_ts".to_string(), ts.to_string());
            query.insert("request_sig".to_string(), sig);
        } else {
            query.insert("app_id".to_string(), creds.app_id.clone());
            if let Some(token) = &self.user_auth_token {
                query.insert("user_auth_token".to_string(), token.clone());
            }
        }

        let url = format!("{}/{}", QOBUZ_API_BASE, endpoint);

        let mut req = self
            .http
            .get(&url)
            .header("X-App-Id", &creds.app_id)
            .header("User-Agent", QOBUZ_FIREFOX_UA);
        if let Some(token) = &self.user_auth_token {
            req = req.header("X-User-Auth-Token", token);
        }
        let resp = req.query(&query).send().await?;

        let status = resp.status();
        let body: Value = resp
            .json()
            .await
            .map_err(|e| StreamingError::Parse(e.to_string()))?;

        if !status.is_success() {
            let msg = body
                .get("message")
                .and_then(Value::as_str)
                .unwrap_or("Unknown Qobuz API error");
            return Err(StreamingError::Api {
                status: status.as_u16(),
                message: msg.to_string(),
            });
        }

        Ok(body)
    }
}

#[cfg(test)]
mod tests {
    use std::collections::HashMap;

    use super::QobuzClient;

    #[test]
    fn signature_matches_verified_track_get_file_url_vector() {
        let params = HashMap::from([
            ("track_id".to_string(), "123".to_string()),
            ("intent".to_string(), "stream".to_string()),
            ("format_id".to_string(), "6".to_string()),
        ]);
        assert_eq!(
            QobuzClient::build_signature("track", "getFileUrl", &params, 1_700_000_000, "secret"),
            "fac4640d8f3bec5a1ba2a90c8aa4f6fb"
        );
    }
}
