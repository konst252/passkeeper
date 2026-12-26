use reqwest::{header, Client};
use semver::Version;
use serde::Deserialize;
use std::path::Path;
use std::time::Duration;

use crate::models::UpdateInfo;

#[derive(Debug, Deserialize)]
struct GhRelease {
    tag_name: String,
    name: Option<String>,
    body: Option<String>,
    published_at: Option<String>,
    html_url: String,
    assets: Vec<GhAsset>,
}

#[derive(Debug, Deserialize)]
struct GhAsset {
    name: String,
    url: String,
    size: u64,
}

pub async fn check_github_update(
    repo: &str,
    github_token: Option<&str>,
) -> Result<UpdateInfo, String> {
    let repo = repo.trim().trim_matches('/');
    if repo.is_empty() || !repo.contains('/') {
        return Err("Некорректное имя репозитория (ожидается владелец/репозиторий)".into());
    }

    let client = Client::builder()
        .timeout(Duration::from_secs(20))
        .user_agent("PassKeeper-Updater/0.1")
        .build()
        .map_err(|e| e.to_string())?;

    let mut req = client
        .get(format!("https://api.github.com/repos/{repo}/releases/latest"))
        .header(header::ACCEPT, "application/vnd.github+json");
    if let Some(tok) = github_token {
        if !tok.trim().is_empty() {
            req = req.bearer_auth(tok.trim());
        }
    }

    let resp = req
        .send()
        .await
        .map_err(|e| format!("Ошибка соединения с GitHub: {e}"))?;

    if resp.status().as_u16() == 404 {
        return Err("Релиз не найден. Проверьте имя репозитория (если репозиторий приватный — укажите read-only токен GitHub).".into());
    }
    if resp.status().as_u16() == 401 {
        return Err("Токен GitHub отклонён (401). Проверьте права Contents: Read.".into());
    }
    if !resp.status().is_success() {
        return Err(format!("GitHub API вернул HTTP {}", resp.status()));
    }

    let rel: GhRelease = resp
        .json()
        .await
        .map_err(|e| format!("Ошибка чтения ответа GitHub: {e}"))?;

    let current_str = env!("CARGO_PKG_VERSION").to_string();
    let latest_str = rel.tag_name.trim_start_matches('v').to_string();

    let update_available = match (Version::parse(&current_str), Version::parse(&latest_str)) {
        (Ok(cur), Ok(lat)) => lat > cur,
        _ => latest_str != current_str,
    };

    #[cfg(target_os = "windows")]
    let target_asset = rel
        .assets
        .iter()
        .find(|a| a.name.to_lowercase().ends_with("setup.exe") || a.name.to_lowercase().ends_with(".exe"));

    #[cfg(target_os = "android")]
    let target_asset = rel
        .assets
        .iter()
        .find(|a| a.name.to_lowercase().ends_with(".apk"));

    #[cfg(not(any(target_os = "windows", target_os = "android")))]
    let target_asset = rel.assets.first();

    Ok(UpdateInfo {
        current_version: current_str,
        latest_version: latest_str,
        update_available,
        release_name: rel.name.unwrap_or_else(|| rel.tag_name.clone()),
        release_notes: rel.body.unwrap_or_default(),
        published_at: rel.published_at.unwrap_or_default(),
        html_url: rel.html_url,
        asset_name: target_asset.map(|a| a.name.clone()),
        asset_api_url: target_asset.map(|a| a.url.clone()),
        asset_size: target_asset.map(|a| a.size),
    })
}

pub async fn download_and_launch_update(
    asset_api_url: &str,
    asset_name: &str,
    github_token: Option<&str>,
    cache_dir: Option<&Path>,
) -> Result<String, String> {
    let client = Client::builder()
        .timeout(Duration::from_secs(180))
        .user_agent("PassKeeper-Updater/0.1")
        .build()
        .map_err(|e| e.to_string())?;

    let mut req = client
        .get(asset_api_url)
        .header(header::ACCEPT, "application/octet-stream");
    if let Some(tok) = github_token {
        if !tok.trim().is_empty() {
            req = req.bearer_auth(tok.trim());
        }
    }

    let resp = req
        .send()
        .await
        .map_err(|e| format!("Не удалось скачать обновление: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("Ошибка загрузки обновления (HTTP {})", resp.status()));
    }

    let bytes = resp
        .bytes()
        .await
        .map_err(|e| format!("Ошибка чтения файла обновления: {e}"))?;

    let safe_name: String = asset_name
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_'))
        .collect();
    let default_name = if cfg!(target_os = "android") {
        "passkeeper-update.apk"
    } else {
        "passkeeper-update.exe"
    };
    let file_name = if safe_name.is_empty() {
        default_name
    } else {
        &safe_name
    };

    #[cfg(target_os = "android")]
    let target_dir = {
        let base = cache_dir
            .map(|p| p.to_path_buf())
            .unwrap_or_else(std::env::temp_dir);
        let dir = base.join("updates");
        std::fs::create_dir_all(&dir)
            .map_err(|e| format!("Не удалось создать папку для обновления: {e}"))?;
        dir
    };

    #[cfg(not(target_os = "android"))]
    let target_dir = {
        let _ = cache_dir;
        std::env::temp_dir()
    };

    let dest = target_dir.join(file_name);

    std::fs::write(&dest, &bytes).map_err(|e| format!("Не удалось сохранить установщик: {e}"))?;

    #[cfg(target_os = "windows")]
    {
        std::process::Command::new(&dest)
            .spawn()
            .map_err(|e| format!("Не удалось запустить установщик: {e}"))?;
    }

    Ok(dest.to_string_lossy().to_string())
}
