
use std::collections::HashMap;
use std::sync::OnceLock;
use std::time::Duration;

use serde_json::{json, Value};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;
use tokio::sync::{oneshot, Mutex};

use super::credentials::get_credentials;
use super::QobuzClient;
use crate::error::StreamingError;

const CALLBACK_PATH: &str = "/qobuz/cb";
const OAUTH_TIMEOUT_SECS: u64 = 180;

const WEB_PRIVATE_KEY: &str = "6lz8C03UDIC7";

enum CallbackOutcome {
    Code(String),
    Failed(StreamingError),
}

struct PendingOauth {
    code_rx: Option<oneshot::Receiver<CallbackOutcome>>,
    cancel_tx: Option<oneshot::Sender<()>>,
    port: u16,
}

fn pending_slot() -> &'static Mutex<Option<PendingOauth>> {
    static PENDING: OnceLock<Mutex<Option<PendingOauth>>> = OnceLock::new();
    PENDING.get_or_init(|| Mutex::new(None))
}

fn first_str<'a>(params: &'a HashMap<String, Value>, names: &[&str]) -> Option<&'a str> {
    names
        .iter()
        .find_map(|name| params.get(*name).and_then(Value::as_str))
        .map(str::trim)
        .filter(|value| !value.is_empty())
}

fn project_session(user_info: Value, uid: &str, token: &str) -> Value {
    let user = user_info.get("user").cloned().unwrap_or(user_info);

    let display_name = user
        .get("display_name")
        .or_else(|| user.get("email"))
        .and_then(Value::as_str)
        .unwrap_or("Qobuz User");

    let has_subscription = user
        .get("subscription")
        .and_then(|s| s.get("is_active"))
        .and_then(Value::as_bool)
        .unwrap_or(false);

    let max_quality = user
        .get("credential")
        .and_then(|c| c.get("max_format_id"))
        .and_then(Value::as_i64)
        .unwrap_or(5);

    json!({
        "status": "success",
        "user_id": uid,
        "user_auth_token": token,
        "display_name": display_name,
        "user": {
            "id": uid,
            "login": display_name,
            "display_name": display_name,
        },
        "is_active": has_subscription,
        "max_format_id": max_quality,
    })
}

async fn write_response(stream: &mut tokio::net::TcpStream, status: &str, body: &str) {
    let response = format!(
        "HTTP/1.1 {status}\r\n\
         Content-Type: text/html; charset=utf-8\r\n\
         Content-Length: {len}\r\n\
         Connection: close\r\n\
         \r\n\
         {body}",
        len = body.len(),
    );
    let _ = stream.write_all(response.as_bytes()).await;
    let _ = stream.flush().await;
}

fn path_matches(request_line: &str, expected_path: &str) -> bool {
    let Some(target) = request_line.split_whitespace().nth(1) else {
        return false;
    };
    let path = target.split('?').next().unwrap_or(target);
    path == expected_path
}

fn parse_query(request_line: &str) -> HashMap<String, String> {
    let mut out = HashMap::new();
    let Some(target) = request_line.split_whitespace().nth(1) else {
        return out;
    };
    let Some(query) = target.split_once('?').map(|(_, q)| q) else {
        return out;
    };
    for pair in query.split('&') {
        let Some((key, value)) = pair.split_once('=') else {
            continue;
        };
        let decoded = urlencoding::decode(value)
            .map(|value| value.trim().to_string())
            .unwrap_or_else(|_| value.to_string());
        out.insert(key.to_string(), decoded);
    }
    out
}

fn code_from_request_line(request_line: &str) -> Option<String> {
    let query = parse_query(request_line);
    for key in ["code_autorisation", "code"] {
        if let Some(value) = query.get(key) {
            if !value.is_empty() {
                return Some(value.clone());
            }
        }
    }
    None
}

const SUCCESS_PAGE: &str = "<!doctype html><html lang=\"zh-CN\"><head><meta charset=\"utf-8\">\
<title>Qobuz 登录成功</title></head><body style=\"font-family:system-ui,sans-serif;\
text-align:center;padding:56px;background:#121212;color:#f5f5f5;\">\
<h2 style=\"color:#6ee7f7;\">Qobuz 登录成功</h2>\
<p>已收到授权，请关闭本页并返回 Atom。</p></body></html>";

const DENIED_PAGE: &str = "<!doctype html><html lang=\"zh-CN\"><head><meta charset=\"utf-8\">\
<title>Qobuz 授权未完成</title></head><body style=\"font-family:system-ui,sans-serif;\
text-align:center;padding:56px;background:#121212;color:#f5f5f5;\">\
<h2 style=\"color:#ff8a80;\">授权未完成</h2>\
<p>请在 Atom 中重试，或改用「粘贴 Token」方式登录。</p></body></html>";

const NOT_FOUND_PAGE: &str = "<!doctype html><html><head><meta charset=\"utf-8\">\
<title>404</title></head><body>Not Found</body></html>";

async fn wait_for_callback(
    listener: TcpListener,
    callback_path: String,
    expected_state: Option<String>,
    mut cancel_rx: oneshot::Receiver<()>,
) -> CallbackOutcome {
    let deadline = tokio::time::Instant::now() + Duration::from_secs(OAUTH_TIMEOUT_SECS);

    loop {
        let accepted = tokio::select! {
            _ = &mut cancel_rx => {
                return CallbackOutcome::Failed(StreamingError::Auth(
                    "本次 Qobuz 授权已被新的登录请求取代".into(),
                ));
            }
            result = tokio::time::timeout_at(deadline, listener.accept()) => result,
        };
        let (mut stream, _peer) = match accepted {
            Ok(Ok(pair)) => pair,
            Ok(Err(error)) => {
                return CallbackOutcome::Failed(StreamingError::Other(format!(
                    "本地回调监听失败: {error}"
                )))
            }
            Err(_) => {
                return CallbackOutcome::Failed(StreamingError::Auth(format!(
                    "Qobuz 授权超时（{OAUTH_TIMEOUT_SECS} 秒内未收到浏览器回调），请重试"
                )))
            }
        };

        let mut buffer = vec![0u8; 8192];
        let read =
            match tokio::time::timeout(Duration::from_secs(10), stream.read(&mut buffer)).await {
                Ok(Ok(n)) => n,
                _ => continue,
            };
        let request = String::from_utf8_lossy(&buffer[..read]).to_string();
        let request_line = request.lines().next().unwrap_or_default().to_string();

        if !path_matches(&request_line, &callback_path) {
            write_response(&mut stream, "404 Not Found", NOT_FOUND_PAGE).await;
            continue;
        }

        let query = parse_query(&request_line);

        if query.contains_key("error") {
            write_response(&mut stream, "200 OK", DENIED_PAGE).await;
            return CallbackOutcome::Failed(StreamingError::Auth("用户取消了 Qobuz 授权".into()));
        }

        if let Some(expected) = &expected_state {
            if let Some(got) = query.get("state") {
                if got != expected {
                    write_response(&mut stream, "400 Bad Request", NOT_FOUND_PAGE).await;
                    continue;
                }
            }
        }

        let Some(code) = code_from_request_line(&request_line) else {
            write_response(&mut stream, "400 Bad Request", NOT_FOUND_PAGE).await;
            continue;
        };

        write_response(&mut stream, "200 OK", SUCCESS_PAGE).await;
        return CallbackOutcome::Code(code);
    }
}

impl QobuzClient {
    pub async fn auth_oauth_start(
        &self,
        params: &HashMap<String, Value>,
    ) -> Result<Value, StreamingError> {
        let creds = get_credentials(&self.http, false).await?;
        let app_id = first_str(params, &["appId", "app_id"])
            .map(str::to_string)
            .unwrap_or_else(|| creds.app_id.clone());

        let redirect_host = first_str(params, &["redirectHost", "redirect_host", "host"]);
        let host = redirect_host.unwrap_or("127.0.0.1");
        if !host
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'.' | b'-'))
        {
            return Err(StreamingError::InvalidParam(
                "无效的 Qobuz 回调主机名".into(),
            ));
        }
        let is_loopback = host == "localhost" || host.starts_with("127.");
        let bind_addr = if is_loopback { "127.0.0.1" } else { "0.0.0.0" };

        let listener = TcpListener::bind((bind_addr, 0)).await.map_err(|error| {
            StreamingError::Other(format!("无法监听回调端口 {bind_addr}: {error}"))
        })?;
        let port = listener
            .local_addr()
            .map_err(|error| StreamingError::Other(format!("无法获取回调端口: {error}")))?
            .port();

        let mut nonce = [0u8; 16];
        getrandom::fill(&mut nonce).map_err(|error| {
            StreamingError::Other(format!("无法生成 Qobuz 授权随机数: {error}"))
        })?;
        let state = nonce
            .iter()
            .map(|byte| format!("{byte:02x}"))
            .collect::<String>();
        let callback_path = format!("{CALLBACK_PATH}/{state}");
        let redirect_uri = format!("http://{host}:{port}{callback_path}?state={state}");

        let auth_url = format!(
            "https://www.qobuz.com/signin/oauth?ext_app_id={}&redirect_url={}&state={}",
            urlencoding::encode(&app_id),
            urlencoding::encode(&redirect_uri),
            urlencoding::encode(&state),
        );

        let (code_tx, code_rx) = oneshot::channel::<CallbackOutcome>();
        let (cancel_tx, cancel_rx) = oneshot::channel::<()>();

        {
            let mut slot = pending_slot().lock().await;
            if let Some(previous) = slot.take() {
                if let Some(cancel) = previous.cancel_tx {
                    let _ = cancel.send(());
                }
            }
            *slot = Some(PendingOauth {
                code_rx: Some(code_rx),
                cancel_tx: Some(cancel_tx),
                port,
            });
        }

        let expected_state = Some(state.clone());
        tokio::spawn(async move {
            let outcome =
                wait_for_callback(listener, callback_path, expected_state, cancel_rx).await;
            let _ = code_tx.send(outcome);
        });

        Ok(json!({
            "status": "success",
            "url": auth_url,
            "port": port,
            "redirectUri": redirect_uri,
            "state": state,
            "expiresIn": OAUTH_TIMEOUT_SECS,
        }))
    }

    pub async fn auth_oauth_await(
        &self,
        params: &HashMap<String, Value>,
    ) -> Result<Value, StreamingError> {
        let (code_rx, port) = {
            let mut slot = pending_slot().lock().await;
            let Some(pending) = slot.as_mut() else {
                return Err(StreamingError::InvalidParam(
                    "没有进行中的 Qobuz 授权，请先调用 auth_oauth_start".into(),
                ));
            };
            let port = pending.port;
            let code_rx = pending
                .code_rx
                .take()
                .ok_or_else(|| StreamingError::InvalidParam("本次 Qobuz 授权已在等待中".into()))?;
            (code_rx, port)
        };

        let received = tokio::time::timeout(Duration::from_secs(OAUTH_TIMEOUT_SECS + 15), code_rx)
            .await
            .map_err(|_| {
                StreamingError::Auth(format!(
                    "Qobuz 授权超时（{OAUTH_TIMEOUT_SECS} 秒内未完成登录），请重试"
                ))
            })?
            .map_err(|_| StreamingError::Auth("Qobuz 授权已取消，请重试".into()))?;

        let mut slot = pending_slot().lock().await;
        if slot.as_ref().map(|pending| pending.port) == Some(port) {
            slot.take();
        }
        drop(slot);

        let code = match received {
            CallbackOutcome::Code(code) => code,
            CallbackOutcome::Failed(error) => return Err(error),
        };

        let creds = get_credentials(&self.http, false).await?;
        let app_id = first_str(params, &["appId", "app_id"])
            .map(str::to_string)
            .unwrap_or_else(|| creds.app_id.clone());
        let private_key = first_str(params, &["privateKey", "private_key"])
            .map(str::to_string)
            .unwrap_or_else(|| WEB_PRIVATE_KEY.to_string());

        let (token, uid) = self.exchange_code(&code, &private_key, &app_id).await?;

        let mut req_params = HashMap::new();
        if !uid.is_empty() {
            req_params.insert("user_id".to_string(), uid.clone());
        }
        let client = QobuzClient::new(
            Some(token.clone()),
            if uid.is_empty() {
                None
            } else {
                Some(uid.clone())
            },
        );
        let user_info = client
            .request("user/get", req_params, false, true, None)
            .await?;
        let user = user_info.get("user").cloned().unwrap_or(user_info);
        let resolved_id = user
            .get("id")
            .map(|value| match value {
                Value::String(text) => text.clone(),
                other => other.to_string(),
            })
            .filter(|value| !value.is_empty())
            .unwrap_or(uid);

        Ok(project_session(
            json!({ "user": user }),
            &resolved_id,
            &token,
        ))
    }

    async fn exchange_code(
        &self,
        code: &str,
        private_key: &str,
        app_id: &str,
    ) -> Result<(String, String), StreamingError> {
        let query = [
            ("code", code),
            ("private_key", private_key),
            ("app_id", app_id),
        ];

        let url = format!("{}/oauth/callback", super::config::QOBUZ_API_BASE);
        let response = self
            .http
            .get(&url)
            .header("X-App-Id", app_id)
            .query(&query)
            .send()
            .await?;

        let status = response.status();
        let body: Value = response
            .json()
            .await
            .map_err(|error| StreamingError::Parse(error.to_string()))?;

        if !status.is_success() {
            let message = body
                .get("message")
                .and_then(Value::as_str)
                .unwrap_or("Qobuz 授权码兑换失败");
            return Err(StreamingError::Api {
                status: status.as_u16(),
                message: message.to_string(),
            });
        }

        let token = first_str_from_value(
            &body,
            &["user_auth_token", "token", "auth_token", "userAuthToken"],
        )
        .ok_or_else(|| StreamingError::Parse("Qobuz 兑换响应缺少 user_auth_token".into()))?;

        let uid = first_str_from_value(&body, &["user_id", "userId", "id"]).unwrap_or_default();

        Ok((token, uid))
    }
}

fn first_str_from_value(value: &Value, names: &[&str]) -> Option<String> {
    names.iter().find_map(|name| {
        value.get(*name).and_then(|candidate| match candidate {
            Value::String(text) if !text.trim().is_empty() => Some(text.trim().to_string()),
            Value::Number(number) => Some(number.to_string()),
            _ => None,
        })
    })
}

#[cfg(test)]
mod tests {
    use serde_json::json;
    use tokio::io::AsyncWriteExt;
    use tokio::net::TcpListener;
    use tokio::sync::oneshot;

    use super::{
        code_from_request_line, first_str_from_value, parse_query, path_matches, project_session,
        wait_for_callback, CallbackOutcome, CALLBACK_PATH,
    };

    async fn spawn_listener(
        expected_state: Option<String>,
    ) -> (
        tokio::task::JoinHandle<CallbackOutcome>,
        u16,
        oneshot::Sender<()>,
    ) {
        let listener = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let (cancel_tx, cancel_rx) = oneshot::channel::<()>();
        let handle = tokio::spawn(async move {
            wait_for_callback(
                listener,
                CALLBACK_PATH.to_string(),
                expected_state,
                cancel_rx,
            )
            .await
        });
        (handle, port, cancel_tx)
    }

    async fn send(port: u16, target: &str) {
        let mut stream = tokio::net::TcpStream::connect(("127.0.0.1", port))
            .await
            .unwrap();
        stream
            .write_all(format!("GET {target} HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n").as_bytes())
            .await
            .unwrap();
        drop(stream);
    }

    #[test]
    fn matches_only_the_configured_callback_path() {
        let secret_path = format!("{CALLBACK_PATH}/secret");
        assert!(path_matches(
            &format!("GET {secret_path}?code_autorisation=abcd1234 HTTP/1.1"),
            &secret_path,
        ));
        assert!(!path_matches(
            &format!("GET {CALLBACK_PATH}?code=x HTTP/1.1"),
            &secret_path
        ));
        assert!(!path_matches("GET /favicon.ico HTTP/1.1", &secret_path));
        assert!(!path_matches("", &secret_path));
    }

    #[test]
    fn extracts_authorization_code_from_live_callback_shape() {
        let line = format!("GET {CALLBACK_PATH}?code_autorisation=HUukQqWc HTTP/1.1");
        assert_eq!(code_from_request_line(&line).as_deref(), Some("HUukQqWc"));
    }

    #[test]
    fn accepts_standard_oauth_code_parameter_as_fallback() {
        let line = format!("GET {CALLBACK_PATH}?state=abc&code=xyz789 HTTP/1.1");
        assert_eq!(code_from_request_line(&line).as_deref(), Some("xyz789"));
    }

    #[test]
    fn ignores_requests_without_a_code() {
        let line = format!("GET {CALLBACK_PATH}?foo=bar HTTP/1.1");
        assert_eq!(code_from_request_line(&line), None);
        assert_eq!(code_from_request_line("GET / HTTP/1.1"), None);
    }

    #[test]
    fn decodes_percent_escaped_code_values() {
        let line = format!("GET {CALLBACK_PATH}?code_autorisation=a%2Bb%20c HTTP/1.1");
        assert_eq!(code_from_request_line(&line).as_deref(), Some("a+b c"));
    }

    #[tokio::test]
    async fn listener_skips_unrelated_requests_and_returns_the_code() {
        let (server, port, _cancel) = spawn_listener(None).await;

        send(port, "/favicon.ico").await;
        send(port, &format!("{CALLBACK_PATH}?code_autorisation=HUukQqWc")).await;

        match server.await.unwrap() {
            CallbackOutcome::Code(code) => assert_eq!(code, "HUukQqWc"),
            CallbackOutcome::Failed(error) => panic!("应拿到授权码，实际失败: {error}"),
        }
    }

    #[tokio::test]
    async fn listener_requires_the_random_callback_path() {
        let listener = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let (cancel_tx, cancel_rx) = oneshot::channel::<()>();
        let secret_path = format!("{CALLBACK_PATH}/secret");
        let server =
            tokio::spawn(
                async move { wait_for_callback(listener, secret_path, None, cancel_rx).await },
            );

        send(port, &format!("{CALLBACK_PATH}?code_autorisation=evil")).await;
        send(
            port,
            &format!("{CALLBACK_PATH}/secret?code_autorisation=good"),
        )
        .await;
        match server.await.unwrap() {
            CallbackOutcome::Code(code) => assert_eq!(code, "good"),
            CallbackOutcome::Failed(error) => panic!("应拿到正确路径的授权码: {error}"),
        }
        drop(cancel_tx);
    }

    #[tokio::test]
    async fn listener_reports_user_denial_even_without_state() {
        let (server, port, _cancel) = spawn_listener(Some("expected".into())).await;

        send(port, &format!("{CALLBACK_PATH}?error=access_denied")).await;

        match server.await.unwrap() {
            CallbackOutcome::Failed(_) => {}
            CallbackOutcome::Code(code) => panic!("拒绝授权不应拿到授权码: {code}"),
        }
    }

    #[tokio::test]
    async fn listener_does_not_treat_lookalike_error_key_as_denial() {
        let (server, port, _cancel) = spawn_listener(None).await;

        send(
            port,
            &format!("{CALLBACK_PATH}?noterror=1&code_autorisation=HUukQqWc"),
        )
        .await;

        match server.await.unwrap() {
            CallbackOutcome::Code(code) => assert_eq!(code, "HUukQqWc"),
            CallbackOutcome::Failed(error) => panic!("不应被判为拒绝授权: {error}"),
        }
    }

    #[tokio::test]
    async fn listener_rejects_callback_with_wrong_state() {
        let (server, port, _cancel) = spawn_listener(Some("expected".into())).await;

        send(
            port,
            &format!("{CALLBACK_PATH}?code_autorisation=evil&state=other"),
        )
        .await;
        send(
            port,
            &format!("{CALLBACK_PATH}?code_autorisation=good&state=expected"),
        )
        .await;

        match server.await.unwrap() {
            CallbackOutcome::Code(code) => assert_eq!(code, "good"),
            CallbackOutcome::Failed(error) => panic!("应拿到授权码，实际失败: {error}"),
        }
    }

    #[tokio::test]
    async fn listener_accepts_callback_without_state() {
        let (server, port, _cancel) = spawn_listener(Some("expected".into())).await;

        send(port, &format!("{CALLBACK_PATH}?code_autorisation=HUukQqWc")).await;

        match server.await.unwrap() {
            CallbackOutcome::Code(code) => assert_eq!(code, "HUukQqWc"),
            CallbackOutcome::Failed(error) => {
                panic!("Qobuz 不回传 state 时也必须接受回调，实际失败: {error}")
            }
        }
    }

    #[tokio::test]
    async fn listener_stops_immediately_when_cancelled() {
        let (server, _port, cancel) = spawn_listener(None).await;

        cancel.send(()).unwrap();

        match server.await.unwrap() {
            CallbackOutcome::Failed(_) => {}
            CallbackOutcome::Code(code) => panic!("被取消的监听不应拿到授权码: {code}"),
        }
    }

    #[test]
    fn parses_query_keys_exactly() {
        let line = format!("GET {CALLBACK_PATH}?a=1&error=&state=xyz HTTP/1.1");
        let query = parse_query(&line);
        assert_eq!(query.get("a").map(String::as_str), Some("1"));
        assert_eq!(query.get("state").map(String::as_str), Some("xyz"));
        assert!(query.contains_key("error"));
        assert!(!query.contains_key("noterror"));
        assert!(parse_query("GET /qobuz/cb HTTP/1.1").is_empty());
        assert!(parse_query("").is_empty());
    }

    #[test]
    fn reads_token_and_user_id_from_numeric_or_string_fields() {
        let body = json!({ "user_auth_token": "tok123", "user_id": 2961963 });
        assert_eq!(
            first_str_from_value(&body, &["user_auth_token", "token"]).as_deref(),
            Some("tok123")
        );
        assert_eq!(
            first_str_from_value(&body, &["user_id", "userId"]).as_deref(),
            Some("2961963")
        );
        assert_eq!(first_str_from_value(&json!({}), &["token"]), None);
    }

    #[test]
    fn projects_session_with_real_user_id_and_subscription() {
        let user_info = json!({
            "user": {
                "id": 2961963,
                "display_name": "Tester",
                "subscription": { "is_active": true },
                "credential": { "max_format_id": 27 }
            }
        });
        let session = project_session(user_info, "2961963", "tok123");
        assert_eq!(session["user_id"], "2961963");
        assert_eq!(session["user_auth_token"], "tok123");
        assert_eq!(session["display_name"], "Tester");
        assert_eq!(session["is_active"], true);
        assert_eq!(session["max_format_id"], 27);
        assert_eq!(session["user"]["id"], "2961963");
    }

    #[test]
    fn projects_session_with_safe_defaults_when_fields_are_missing() {
        let session = project_session(json!({}), "42", "tok");
        assert_eq!(session["display_name"], "Qobuz User");
        assert_eq!(session["is_active"], false);
        assert_eq!(session["max_format_id"], 5);
    }
}
