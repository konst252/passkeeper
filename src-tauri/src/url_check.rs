use std::sync::Arc;
use std::time::Duration;

use reqwest::{redirect::Policy, Client, StatusCode};
use serde::{Deserialize, Serialize};
use tokio::sync::Semaphore;

const MAX_CONCURRENT_CHECKS: usize = 12;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UrlCheckInput {
    pub id: String,
    pub url: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UrlCheckResult {
    pub id: String,
    pub url: String,
    /// One of: "ok", "restricted", "not_found", "server_error", "dead", "invalid"
    pub status: String,
    pub http_code: Option<u16>,
    pub final_url: Option<String>,
    pub message: String,
}

fn normalize_http_url(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    let candidate = if trimmed.starts_with("http://")
        || trimmed.starts_with("https://")
        || trimmed.to_lowercase().starts_with("http://")
        || trimmed.to_lowercase().starts_with("https://")
    {
        trimmed.to_string()
    } else if trimmed.contains("://") {
        // Non-http(s) scheme
        return None;
    } else {
        format!("https://{trimmed}")
    };
    let parsed = reqwest::Url::parse(&candidate).ok()?;
    match parsed.scheme() {
        "http" | "https" => Some(parsed.to_string()),
        _ => None,
    }
}

async fn check_single(client: Client, input: UrlCheckInput) -> UrlCheckResult {
    let Some(target) = normalize_http_url(&input.url) else {
        return UrlCheckResult {
            id: input.id,
            url: input.url,
            status: "invalid".into(),
            http_code: None,
            final_url: None,
            message: "Некорректный адрес".into(),
        };
    };

    let head_res = client.head(&target).send().await;
    let resp = match head_res {
        Ok(r)
            if matches!(
                r.status(),
                StatusCode::METHOD_NOT_ALLOWED
                    | StatusCode::FORBIDDEN
                    | StatusCode::BAD_REQUEST
                    | StatusCode::NOT_IMPLEMENTED
            ) =>
        {
            client.get(&target).send().await
        }
        Ok(r) => Ok(r),
        Err(_) => client.get(&target).send().await,
    };

    match resp {
        Ok(r) => {
            let code = r.status().as_u16();
            let final_str = r.url().to_string();
            let final_url = if final_str != target {
                Some(final_str)
            } else {
                None
            };

            let (status, message) = if r.status().is_success() || r.status().is_redirection() {
                ("ok", format!("Работает (HTTP {code})"))
            } else if matches!(
                r.status(),
                StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN | StatusCode::TOO_MANY_REQUESTS
            ) {
                (
                    "restricted",
                    format!("Жив, закрыт от проверок (HTTP {code})"),
                )
            } else if matches!(r.status(), StatusCode::NOT_FOUND | StatusCode::GONE) {
                ("not_found", format!("Страница не найдена (HTTP {code})"))
            } else if r.status().is_server_error() {
                ("server_error", format!("Ошибка сервера (HTTP {code})"))
            } else {
                ("restricted", format!("Ответ HTTP {code}"))
            };

            UrlCheckResult {
                id: input.id,
                url: target,
                status: status.into(),
                http_code: Some(code),
                final_url,
                message,
            }
        }
        Err(err) => {
            let msg = if err.is_timeout() {
                "Таймаут ответа".to_string()
            } else if err.is_connect() {
                "Не удалось подключиться (домен/сайт недоступен)".to_string()
            } else {
                format!("Ошибка: {}", short_err(&err.to_string()))
            };
            UrlCheckResult {
                id: input.id,
                url: target,
                status: "dead".into(),
                http_code: None,
                final_url: None,
                message: msg,
            }
        }
    }
}

fn short_err(s: &str) -> String {
    let trimmed = s.trim();
    if trimmed.chars().count() > 80 {
        let mut out: String = trimmed.chars().take(77).collect();
        out.push_str("...");
        out
    } else {
        trimmed.to_string()
    }
}

pub async fn check_urls_batch(inputs: Vec<UrlCheckInput>) -> Result<Vec<UrlCheckResult>, String> {
    let client = Client::builder()
        .timeout(Duration::from_secs(7))
        .connect_timeout(Duration::from_secs(4))
        .redirect(Policy::limited(5))
        .user_agent("Mozilla/5.0 (compatible; PassKeeper-LinkCheck/0.1)")
        .build()
        .map_err(|e| format!("Не удалось создать HTTP-клиент: {e}"))?;

    let sem = Arc::new(Semaphore::new(MAX_CONCURRENT_CHECKS));
    let mut handles = Vec::with_capacity(inputs.len());

    for item in inputs {
        let sem_c = sem.clone();
        let cli_c = client.clone();
        handles.push(tokio::spawn(async move {
            let _permit = sem_c.acquire().await;
            check_single(cli_c, item).await
        }));
    }

    let mut results = Vec::with_capacity(handles.len());
    for h in handles {
        if let Ok(res) = h.await {
            results.push(res);
        }
    }
    Ok(results)
}
