use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use chrono::Utc;
use tauri::{AppHandle, Manager, State};
use uuid::Uuid;
use zeroize::Zeroize;

use crate::backup;
use crate::crypto::{decrypt_vault, encrypt_vault};
use crate::html_export::export_encrypted_html;
use crate::keystore;
use crate::legacy_import::{parse_pk_outfile_html, parse_pk_xml};
use crate::merge::merge_vaults;
use crate::models::{
    AppSettings, AppSettingsPublic, BackupInfo, ImportSummary, SyncMode, SyncResult,
    SyncSettingsPublic, UpdateInfo, Vault, VaultStatus,
};
use crate::sync::local_folder;
use crate::sync::webdav::WebDavClient;
use crate::updater::{check_github_update, download_and_launch_update};
use crate::url_check::{check_urls_batch, UrlCheckInput, UrlCheckResult};

pub struct AppState {
    pub app_data_dir: PathBuf,
    pub inner: Mutex<RuntimeState>,
}

pub struct RuntimeState {
    pub master_password: Option<String>,
    pub vault: Option<Vault>,
    pub settings: AppSettings,
}

impl AppState {
    pub fn new(app: &AppHandle) -> Result<Self, String> {
        let app_data_dir = app
            .path()
            .app_data_dir()
            .map_err(|e| format!("Не удалось получить папку данных приложения: {e}"))?;
        fs::create_dir_all(&app_data_dir)
            .map_err(|e| format!("Не удалось создать папку данных: {e}"))?;
        let settings = load_settings(&app_data_dir);
        Ok(Self {
            app_data_dir,
            inner: Mutex::new(RuntimeState {
                master_password: None,
                vault: None,
                settings,
            }),
        })
    }
}

fn vault_file_path(dir: &Path) -> PathBuf {
    dir.join("vault.pkv")
}

fn settings_file_path(dir: &Path) -> PathBuf {
    dir.join("settings.json")
}

fn load_settings(dir: &Path) -> AppSettings {
    let p = settings_file_path(dir);
    if !p.exists() {
        return AppSettings::default();
    }
    fs::read_to_string(&p)
        .ok()
        .and_then(|s| serde_json::from_str::<AppSettings>(&s).ok())
        .unwrap_or_default()
}

fn save_settings(dir: &Path, settings: &AppSettings) -> Result<(), String> {
    let p = settings_file_path(dir);
    let json = serde_json::to_string_pretty(settings).map_err(|e| e.to_string())?;
    fs::write(p, json).map_err(|e| format!("Не удалось сохранить настройки: {e}"))
}

fn save_local_vault(dir: &Path, bytes: &[u8]) -> Result<(), String> {
    let target = vault_file_path(dir);
    let tmp = dir.join("vault.pkv.tmp");
    fs::write(&tmp, bytes).map_err(|e| format!("Не удалось записать временный файл базы: {e}"))?;
    fs::rename(&tmp, &target).map_err(|e| format!("Не удалось сохранить файл базы: {e}"))?;
    let _ = backup::save_backup(dir, bytes);
    Ok(())
}

fn to_public_settings(dir: &Path, s: &AppSettings) -> AppSettingsPublic {
    AppSettingsPublic {
        sync: SyncSettingsPublic {
            mode: s.sync.mode.clone(),
            webdav_url: s.sync.webdav_url.clone(),
            webdav_username: s.sync.webdav_username.clone(),
            has_webdav_password: keystore::get_webdav_password(dir).is_some(),
            remote_folder: s.sync.remote_folder.clone(),
            remote_filename: s.sync.remote_filename.clone(),
            local_folder_path: s.sync.local_folder_path.clone(),
            auto_sync_interval_sec: s.sync.auto_sync_interval_sec,
        },
        auto_lock_minutes: s.auto_lock_minutes,
        clipboard_clear_seconds: s.clipboard_clear_seconds,
        theme: s.theme.clone(),
        biometric_enabled: s.biometric_enabled,
        biometric_auto_prompt: s.biometric_auto_prompt,
        last_sync_at: s.last_sync_at,
        github_repo: s.github_repo.clone(),
        has_github_token: keystore::get_github_token(dir).is_some(),
    }
}

#[tauri::command]
pub fn get_current_vault(state: State<'_, AppState>) -> Result<Option<Vault>, String> {
    let guard = state.inner.lock().map_err(|_| "Lock error")?;
    Ok(guard.vault.clone())
}

#[tauri::command]
pub fn get_status(state: State<'_, AppState>) -> Result<VaultStatus, String> {
    let guard = state.inner.lock().map_err(|_| "Lock error")?;
    let vpath = vault_file_path(&state.app_data_dir);
    Ok(VaultStatus {
        exists: vpath.exists(),
        unlocked: guard.vault.is_some(),
        has_biometric_secret: guard.settings.biometric_enabled
            && keystore::get_biometric_master(&state.app_data_dir).is_some(),
        vault_path: vpath.to_string_lossy().to_string(),
        settings: to_public_settings(&state.app_data_dir, &guard.settings),
    })
}

#[tauri::command]
pub fn create_vault(
    state: State<'_, AppState>,
    master_password: String,
) -> Result<Vault, String> {
    if master_password.chars().count() < 4 {
        return Err("Мастер-пароль должен содержать минимум 4 символа".into());
    }
    let vault = Vault::empty();
    let encrypted = encrypt_vault(&vault, &master_password).map_err(|e| e.to_string())?;
    save_local_vault(&state.app_data_dir, &encrypted)?;

    let mut guard = state.inner.lock().map_err(|_| "Lock error")?;
    guard.master_password = Some(master_password);
    guard.vault = Some(vault.clone());
    Ok(vault)
}

#[tauri::command]
pub fn unlock_vault(
    state: State<'_, AppState>,
    master_password: String,
) -> Result<Vault, String> {
    let vpath = vault_file_path(&state.app_data_dir);
    if !vpath.exists() {
        return Err("Файл базы не найден".into());
    }
    let data = fs::read(&vpath).map_err(|e| format!("Не удалось прочитать базу: {e}"))?;
    let vault = decrypt_vault(&data, &master_password).map_err(|e| e.to_string())?;

    let mut guard = state.inner.lock().map_err(|_| "Lock error")?;
    guard.master_password = Some(master_password);
    guard.vault = Some(vault.clone());
    Ok(vault)
}

#[tauri::command]
pub fn unlock_with_biometric(state: State<'_, AppState>) -> Result<Vault, String> {
    let pw = keystore::get_biometric_master(&state.app_data_dir)
        .ok_or_else(|| "Биометрический вход не настроен. Войдите по мастер-паролю.".to_string())?;
    unlock_vault(state, pw)
}

#[tauri::command]
pub fn set_biometric_enabled(
    state: State<'_, AppState>,
    enabled: bool,
) -> Result<AppSettingsPublic, String> {
    let mut guard = state.inner.lock().map_err(|_| "Lock error")?;
    if enabled {
        let pw = guard
            .master_password
            .clone()
            .ok_or_else(|| "Сначала разблокируйте базу".to_string())?;
        keystore::set_biometric_master(&state.app_data_dir, &pw)?;
    } else {
        keystore::clear_biometric_master(&state.app_data_dir)?;
    }
    guard.settings.biometric_enabled = enabled;
    save_settings(&state.app_data_dir, &guard.settings)?;
    Ok(to_public_settings(&state.app_data_dir, &guard.settings))
}

#[tauri::command]
pub fn set_biometric_auto_prompt(
    state: State<'_, AppState>,
    enabled: bool,
) -> Result<AppSettingsPublic, String> {
    let mut guard = state.inner.lock().map_err(|_| "Lock error")?;
    guard.settings.biometric_auto_prompt = enabled;
    save_settings(&state.app_data_dir, &guard.settings)?;
    Ok(to_public_settings(&state.app_data_dir, &guard.settings))
}

#[tauri::command]
pub fn lock_vault(state: State<'_, AppState>) -> Result<(), String> {
    let mut guard = state.inner.lock().map_err(|_| "Lock error")?;
    if let Some(mut pw) = guard.master_password.take() {
        pw.zeroize();
    }
    guard.vault = None;
    Ok(())
}

#[tauri::command]
pub fn save_vault(state: State<'_, AppState>, mut vault: Vault) -> Result<Vault, String> {
    let pw = {
        let guard = state.inner.lock().map_err(|_| "Lock error")?;
        guard
            .master_password
            .clone()
            .ok_or_else(|| "База заблокирована".to_string())?
    };

    vault.updated_at = Utc::now().timestamp_millis();
    let encrypted = encrypt_vault(&vault, &pw).map_err(|e| e.to_string())?;
    save_local_vault(&state.app_data_dir, &encrypted)?;

    let mut guard = state.inner.lock().map_err(|_| "Lock error")?;
    guard.vault = Some(vault.clone());
    Ok(vault)
}

#[tauri::command]
pub fn change_master_password(
    state: State<'_, AppState>,
    current_password: String,
    new_password: String,
) -> Result<(), String> {
    if new_password.chars().count() < 4 {
        return Err("Новый мастер-пароль должен содержать минимум 4 символа".into());
    }
    let (vault, bio_enabled) = {
        let guard = state.inner.lock().map_err(|_| "Lock error")?;
        let cur = guard
            .master_password
            .as_deref()
            .ok_or_else(|| "База заблокирована".to_string())?;
        if cur != current_password {
            return Err("Текущий мастер-пароль указан неверно".into());
        }
        let v = guard
            .vault
            .clone()
            .ok_or_else(|| "База заблокирована".to_string())?;
        (v, guard.settings.biometric_enabled)
    };

    let encrypted = encrypt_vault(&vault, &new_password).map_err(|e| e.to_string())?;
    save_local_vault(&state.app_data_dir, &encrypted)?;
    if bio_enabled {
        keystore::set_biometric_master(&state.app_data_dir, &new_password)?;
    }

    let mut guard = state.inner.lock().map_err(|_| "Lock error")?;
    guard.master_password = Some(new_password);
    Ok(())
}

#[tauri::command]
pub fn update_settings(
    state: State<'_, AppState>,
    mode: SyncMode,
    webdav_url: String,
    webdav_username: String,
    webdav_password: Option<String>,
    remote_folder: String,
    remote_filename: String,
    local_folder_path: String,
    auto_sync_interval_sec: u64,
    auto_lock_minutes: u32,
    clipboard_clear_seconds: u32,
    theme: String,
    github_repo: String,
    github_token: Option<String>,
) -> Result<AppSettingsPublic, String> {
    if let Some(pw) = webdav_password {
        if !pw.is_empty() {
            keystore::set_webdav_password(&state.app_data_dir, &pw)?;
        }
    }
    if let Some(tok) = github_token {
        if !tok.is_empty() {
            keystore::set_github_token(&state.app_data_dir, &tok)?;
        }
    }

    let mut guard = state.inner.lock().map_err(|_| "Lock error")?;
    let prev_mode = guard.settings.sync.mode.clone();
    guard.settings.sync.mode = mode.clone();
    guard.settings.sync.webdav_url = if webdav_url.trim().is_empty() {
        "https://webdav.yandex.ru".into()
    } else {
        webdav_url.trim().to_string()
    };
    guard.settings.sync.webdav_username = webdav_username.trim().to_string();
    guard.settings.sync.remote_folder = remote_folder.trim().to_string();
    guard.settings.sync.remote_filename = if remote_filename.trim().is_empty() {
        "vault.pkv".into()
    } else {
        remote_filename.trim().to_string()
    };
    guard.settings.sync.local_folder_path = local_folder_path.trim().to_string();
    guard.settings.sync.auto_sync_interval_sec = auto_sync_interval_sec.max(15);
    guard.settings.auto_lock_minutes = auto_lock_minutes;
    guard.settings.clipboard_clear_seconds = clipboard_clear_seconds;
    guard.settings.theme = theme;
    guard.settings.github_repo = if github_repo.trim().is_empty() {
        "konst252/passkeeper".into()
    } else {
        github_repo.trim().to_string()
    };
    if prev_mode != mode {
        guard.settings.last_remote_etag = None;
    }

    save_settings(&state.app_data_dir, &guard.settings)?;
    Ok(to_public_settings(&state.app_data_dir, &guard.settings))
}

#[tauri::command]
pub fn clear_github_token(state: State<'_, AppState>) -> Result<AppSettingsPublic, String> {
    keystore::set_github_token(&state.app_data_dir, "")?;
    let guard = state.inner.lock().map_err(|_| "Lock error")?;
    Ok(to_public_settings(&state.app_data_dir, &guard.settings))
}

#[tauri::command]
pub fn clear_webdav_password(state: State<'_, AppState>) -> Result<AppSettingsPublic, String> {
    keystore::set_webdav_password(&state.app_data_dir, "")?;
    let guard = state.inner.lock().map_err(|_| "Lock error")?;
    Ok(to_public_settings(&state.app_data_dir, &guard.settings))
}

#[tauri::command]
pub async fn test_sync_connection(
    state: State<'_, AppState>,
    mode: SyncMode,
    webdav_url: String,
    webdav_username: String,
    webdav_password: Option<String>,
    remote_folder: String,
    remote_filename: String,
    local_folder_path: String,
) -> Result<String, String> {
    match mode {
        SyncMode::None => Ok("Синхронизация отключена".into()),
        SyncMode::LocalFolder => {
            local_folder::test_folder(&local_folder_path).map_err(|e| e.to_string())?;
            Ok("Локальная папка доступна".into())
        }
        SyncMode::YandexWebDav => {
            let pw = match webdav_password.filter(|p| !p.is_empty()) {
                Some(p) => p,
                None => keystore::get_webdav_password(&state.app_data_dir).ok_or_else(|| {
                    "Введите пароль приложения WebDAV (Яндекс ID → Безопасность → Пароли приложений)".to_string()
                })?,
            };
            let client = WebDavClient::new(
                &webdav_url,
                &webdav_username,
                &pw,
                &remote_folder,
                &remote_filename,
            )
            .map_err(|e| e.to_string())?;
            client.test_connection().await.map_err(|e| e.to_string())?;
            Ok("Подключение к Яндекс.Диску успешно!".into())
        }
    }
}

/// First-run helper for PC #2 and Android: connects to Yandex.Disk WebDAV, downloads existing
/// vault.pkv, verifies master password, stores locally, and unlocks immediately.
#[tauri::command]
pub async fn connect_and_pull_vault(
    state: State<'_, AppState>,
    webdav_url: String,
    webdav_username: String,
    webdav_password: String,
    remote_folder: String,
    remote_filename: String,
    master_password: String,
) -> Result<Vault, String> {
    let fname = if remote_filename.trim().is_empty() {
        "vault.pkv"
    } else {
        remote_filename.trim()
    };
    let client = WebDavClient::new(
        &webdav_url,
        &webdav_username,
        &webdav_password,
        &remote_folder,
        fname,
    )
    .map_err(|e| e.to_string())?;

    let (bytes, meta) = client.download().await.map_err(|e| {
        if matches!(e, crate::sync::SyncError::NotFound) {
            "На Яндекс.Диске ещё нет файла базы (vault.pkv). Сначала создайте и синхронизируйте базу на первом ПК.".to_string()
        } else {
            e.to_string()
        }
    })?;

    let vault = decrypt_vault(&bytes, &master_password).map_err(|e| e.to_string())?;
    save_local_vault(&state.app_data_dir, &bytes)?;
    keystore::set_webdav_password(&state.app_data_dir, &webdav_password)?;

    let mut guard = state.inner.lock().map_err(|_| "Lock error")?;
    guard.settings.sync.mode = SyncMode::YandexWebDav;
    guard.settings.sync.webdav_url = if webdav_url.trim().is_empty() {
        "https://webdav.yandex.ru".into()
    } else {
        webdav_url.trim().to_string()
    };
    guard.settings.sync.webdav_username = webdav_username.trim().to_string();
    guard.settings.sync.remote_folder = remote_folder.trim().to_string();
    guard.settings.sync.remote_filename = fname.to_string();
    guard.settings.last_remote_etag = meta.etag;
    guard.settings.last_sync_at = Some(Utc::now().timestamp_millis());
    save_settings(&state.app_data_dir, &guard.settings)?;

    guard.master_password = Some(master_password);
    guard.vault = Some(vault.clone());
    Ok(vault)
}

#[tauri::command]
pub async fn sync_now(state: State<'_, AppState>, force_push: bool) -> Result<SyncResult, String> {
    let (settings, local_vault, master_password) = {
        let guard = state.inner.lock().map_err(|_| "Lock error")?;
        let v = guard
            .vault
            .clone()
            .ok_or_else(|| "База заблокирована".to_string())?;
        let pw = guard
            .master_password
            .clone()
            .ok_or_else(|| "База заблокирована".to_string())?;
        (guard.settings.clone(), v, pw)
    };

    let now = Utc::now().timestamp_millis();
    if settings.sync.mode == SyncMode::None {
        return Ok(SyncResult {
            status: "disabled".into(),
            message: "Облачная синхронизация выключена".into(),
            synced_at: now,
            merged: false,
            uploaded: false,
            downloaded: false,
            vault: None,
        });
    }

    match settings.sync.mode {
        SyncMode::YandexWebDav => {
            let pw = keystore::get_webdav_password(&state.app_data_dir).ok_or_else(|| {
                "Не задан пароль приложения WebDAV в настройках".to_string()
            })?;
            let client = WebDavClient::new(
                &settings.sync.webdav_url,
                &settings.sync.webdav_username,
                &pw,
                &settings.sync.remote_folder,
                &settings.sync.remote_filename,
            )
            .map_err(|e| e.to_string())?;

            let remote_meta = client.remote_metadata().await.map_err(|e| e.to_string())?;
            let mut merged_vault = local_vault.clone();
            let mut downloaded = false;
            let mut merged = false;
            let mut uploaded = false;
            let mut new_etag = settings.last_remote_etag.clone();

            match remote_meta {
                None => {
                    // Remote file does not exist yet — upload ours
                    let enc = encrypt_vault(&merged_vault, &master_password)
                        .map_err(|e| e.to_string())?;
                    let meta = client.upload_atomic(&enc).await.map_err(|e| e.to_string())?;
                    new_etag = meta.etag;
                    uploaded = true;
                }
                Some(rm) => {
                    let remote_changed = rm.etag != settings.last_remote_etag;
                    if remote_changed && !force_push {
                        let (r_bytes, dl_meta) =
                            client.download().await.map_err(|e| e.to_string())?;
                        let r_vault = decrypt_vault(&r_bytes, &master_password).map_err(|_| {
                            "Не удалось расшифровать облачную базу: мастер-пароли не совпадают или файл повреждён".to_string()
                        })?;
                        downloaded = true;
                        let (res, changed_vs_local) = merge_vaults(&local_vault, &r_vault);
                        let (_, local_has_newer) = merge_vaults(&r_vault, &local_vault);
                        merged_vault = res;
                        merged = changed_vs_local && local_has_newer;

                        if changed_vs_local {
                            let enc = encrypt_vault(&merged_vault, &master_password)
                                .map_err(|e| e.to_string())?;
                            save_local_vault(&state.app_data_dir, &enc)?;
                        }
                        if local_has_newer {
                            let enc = encrypt_vault(&merged_vault, &master_password)
                                .map_err(|e| e.to_string())?;
                            let up_meta = client
                                .upload_atomic(&enc)
                                .await
                                .map_err(|e| e.to_string())?;
                            new_etag = up_meta.etag;
                            uploaded = true;
                        } else {
                            new_etag = dl_meta.etag;
                        }
                    } else if force_push
                        || settings.last_sync_at.map(|t| local_vault.updated_at > t).unwrap_or(true)
                    {
                        let enc = encrypt_vault(&merged_vault, &master_password)
                            .map_err(|e| e.to_string())?;
                        let up_meta = client
                            .upload_atomic(&enc)
                            .await
                            .map_err(|e| e.to_string())?;
                        new_etag = up_meta.etag;
                        uploaded = true;
                    }
                }
            }

            {
                let mut guard = state.inner.lock().map_err(|_| "Lock error")?;
                guard.settings.last_remote_etag = new_etag;
                guard.settings.last_sync_at = Some(now);
                save_settings(&state.app_data_dir, &guard.settings)?;
                if downloaded {
                    guard.vault = Some(merged_vault.clone());
                }
            }

            let message = if merged {
                "База объединена и синхронизирована".into()
            } else if uploaded && downloaded {
                "Обновления отправлены и получены".into()
            } else if uploaded {
                "Изменения сохранены в Яндекс.Диск".into()
            } else if downloaded {
                "Загружена свежая версия с Яндекс.Диска".into()
            } else {
                "База актуальна".into()
            };

            Ok(SyncResult {
                status: "ok".into(),
                message,
                synced_at: now,
                merged,
                uploaded,
                downloaded,
                vault: if downloaded { Some(merged_vault) } else { None },
            })
        }
        SyncMode::LocalFolder => {
            let folder = &settings.sync.local_folder_path;
            let filename = &settings.sync.remote_filename;
            let rm = local_folder::remote_metadata(folder, filename).map_err(|e| e.to_string())?;
            let mut merged_vault = local_vault.clone();
            let mut downloaded = false;
            let mut uploaded = false;
            let mut merged = false;
            let mut new_etag = settings.last_remote_etag.clone();

            match rm {
                None => {
                    let enc = encrypt_vault(&merged_vault, &master_password)
                        .map_err(|e| e.to_string())?;
                    let meta = local_folder::upload_atomic(folder, filename, &enc)
                        .map_err(|e| e.to_string())?;
                    new_etag = meta.etag;
                    uploaded = true;
                }
                Some(meta) => {
                    if meta.etag != settings.last_remote_etag && !force_push {
                        let (r_bytes, dl_meta) =
                            local_folder::download(folder, filename).map_err(|e| e.to_string())?;
                        let r_vault = decrypt_vault(&r_bytes, &master_password)
                            .map_err(|_| "Не удалось расшифровать файл из локальной папки".to_string())?;
                        downloaded = true;
                        let (res, changed_vs_local) = merge_vaults(&local_vault, &r_vault);
                        let (_, local_has_newer) = merge_vaults(&r_vault, &local_vault);
                        merged_vault = res;
                        merged = changed_vs_local && local_has_newer;

                        if changed_vs_local {
                            let enc = encrypt_vault(&merged_vault, &master_password)
                                .map_err(|e| e.to_string())?;
                            save_local_vault(&state.app_data_dir, &enc)?;
                        }
                        if local_has_newer {
                            let enc = encrypt_vault(&merged_vault, &master_password)
                                .map_err(|e| e.to_string())?;
                            let up = local_folder::upload_atomic(folder, filename, &enc)
                                .map_err(|e| e.to_string())?;
                            new_etag = up.etag;
                            uploaded = true;
                        } else {
                            new_etag = dl_meta.etag;
                        }
                    } else if force_push
                        || settings.last_sync_at.map(|t| local_vault.updated_at > t).unwrap_or(true)
                    {
                        let enc = encrypt_vault(&merged_vault, &master_password)
                            .map_err(|e| e.to_string())?;
                        let up = local_folder::upload_atomic(folder, filename, &enc)
                            .map_err(|e| e.to_string())?;
                        new_etag = up.etag;
                        uploaded = true;
                    }
                }
            }

            {
                let mut guard = state.inner.lock().map_err(|_| "Lock error")?;
                guard.settings.last_remote_etag = new_etag;
                guard.settings.last_sync_at = Some(now);
                save_settings(&state.app_data_dir, &guard.settings)?;
                if downloaded {
                    guard.vault = Some(merged_vault.clone());
                }
            }

            Ok(SyncResult {
                status: "ok".into(),
                message: if merged {
                    "База объединена с локальной папкой".into()
                } else if uploaded {
                    "Сохранено в локальную папку облака".into()
                } else if downloaded {
                    "Загружено из локальной папки облака".into()
                } else {
                    "База актуальна".into()
                },
                synced_at: now,
                merged,
                uploaded,
                downloaded,
                vault: if downloaded { Some(merged_vault) } else { None },
            })
        }
        SyncMode::None => unreachable!(),
    }
}

#[tauri::command]
pub fn import_legacy_file(
    state: State<'_, AppState>,
    file_path: String,
    legacy_password: Option<String>,
) -> Result<ImportSummary, String> {
    let raw = fs::read(&file_path).map_err(|e| format!("Не удалось прочитать файл: {e}"))?;
    let lower = file_path.to_lowercase();

    if lower.ends_with(".dat") {
        return Err("Файлы .dat из PK.exe (и папки PKBackUp) зашифрованы в закрытом формате. Откройте базу в старом PK.exe и сделайте экспорт в Outfile.xml (или Outfile.html).".into());
    }

    let (new_sections, new_entries) = if lower.ends_with(".html") || lower.ends_with(".htm") {
        let pw = legacy_password.unwrap_or_default();
        parse_pk_outfile_html(&raw, &pw)?
    } else if lower.ends_with(".xml") {
        parse_pk_xml(&raw)?
    } else {
        // Fallback: detect by content
        let prefix = String::from_utf8_lossy(&raw[..raw.len().min(200)]).to_lowercase();
        if prefix.contains("<?xml") || prefix.contains("<section") || prefix.contains("<razdel") {
            parse_pk_xml(&raw)?
        } else {
            let pw = legacy_password.unwrap_or_default();
            parse_pk_outfile_html(&raw, &pw)?
        }
    };

    let (mut vault, master_password) = {
        let guard = state.inner.lock().map_err(|_| "Lock error")?;
        let v = guard
            .vault
            .clone()
            .ok_or_else(|| "Сначала разблокируйте базу".to_string())?;
        let pw = guard
            .master_password
            .clone()
            .ok_or_else(|| "Сначала разблокируйте базу".to_string())?;
        (v, pw)
    };

    let now = Utc::now().timestamp_millis();
    let mut section_id_map = std::collections::HashMap::new();
    let mut sections_added = 0usize;

    for s in new_sections {
        if let Some(existing) = vault
            .sections
            .iter()
            .find(|x| x.deleted_at.is_none() && x.name.eq_ignore_ascii_case(&s.name))
        {
            section_id_map.insert(s.id, existing.id.clone());
        } else {
            let new_id = s.id.clone();
            section_id_map.insert(s.id.clone(), new_id);
            vault.sections.push(s);
            sections_added += 1;
        }
    }

    let mut entries_added = 0usize;
    for mut e in new_entries {
        if let Some(mapped_sec) = section_id_map.get(&e.section_id) {
            e.section_id = mapped_sec.clone();
        }
        let is_dup = vault.entries.iter().any(|existing| {
            existing.deleted_at.is_none()
                && existing.section_id == e.section_id
                && existing.title == e.title
                && existing.login == e.login
                && existing.password == e.password
        });
        if is_dup {
            continue;
        }
        e.id = Uuid::new_v4().to_string();
        e.updated_at = now;
        vault.entries.push(e);
        entries_added += 1;
    }

    // Remove auto-created empty "Общие" section if it has no entries and we imported real sections
    if sections_added > 0 {
        let mut removable_id: Option<String> = None;
        for s in &vault.sections {
            if s.name == "Общие"
                && !vault
                    .entries
                    .iter()
                    .any(|e| e.deleted_at.is_none() && e.section_id == s.id)
            {
                removable_id = Some(s.id.clone());
                break;
            }
        }
        if let Some(rid) = removable_id {
            if let Some(sec) = vault.sections.iter_mut().find(|s| s.id == rid) {
                sec.deleted_at = Some(now);
                sec.updated_at = now;
            }
        }
    }

    vault.updated_at = now;
    let enc = encrypt_vault(&vault, &master_password).map_err(|e| e.to_string())?;
    save_local_vault(&state.app_data_dir, &enc)?;

    let mut guard = state.inner.lock().map_err(|_| "Lock error")?;
    guard.vault = Some(vault.clone());

    Ok(ImportSummary {
        sections_added,
        entries_added,
        vault,
    })
}

#[tauri::command]
pub fn export_html_backup(state: State<'_, AppState>, target_path: String) -> Result<(), String> {
    let (vault, pw) = {
        let guard = state.inner.lock().map_err(|_| "Lock error")?;
        let v = guard
            .vault
            .clone()
            .ok_or_else(|| "База заблокирована".to_string())?;
        let pw = guard
            .master_password
            .clone()
            .ok_or_else(|| "База заблокирована".to_string())?;
        (v, pw)
    };
    let html = export_encrypted_html(&vault, &pw)?;
    fs::write(&target_path, html).map_err(|e| format!("Не удалось сохранить HTML: {e}"))
}

#[tauri::command]
pub fn list_backups(state: State<'_, AppState>) -> Result<Vec<BackupInfo>, String> {
    backup::list_backups(&state.app_data_dir)
}

#[tauri::command]
pub fn restore_backup(state: State<'_, AppState>, filename: String) -> Result<Vault, String> {
    let pw = {
        let guard = state.inner.lock().map_err(|_| "Lock error")?;
        guard
            .master_password
            .clone()
            .ok_or_else(|| "База заблокирована".to_string())?
    };
    let data = backup::read_backup(&state.app_data_dir, &filename)?;
    let mut vault = decrypt_vault(&data, &pw).map_err(|e| e.to_string())?;
    vault.updated_at = Utc::now().timestamp_millis();
    let enc = encrypt_vault(&vault, &pw).map_err(|e| e.to_string())?;
    save_local_vault(&state.app_data_dir, &enc)?;

    let mut guard = state.inner.lock().map_err(|_| "Lock error")?;
    guard.vault = Some(vault.clone());
    Ok(vault)
}

#[tauri::command]
pub async fn check_for_updates(state: State<'_, AppState>) -> Result<UpdateInfo, String> {
    let repo = {
        let guard = state.inner.lock().map_err(|_| "Lock error")?;
        guard.settings.github_repo.clone()
    };
    let token = keystore::get_github_token(&state.app_data_dir);
    check_github_update(&repo, token.as_deref()).await
}

#[tauri::command]
pub async fn install_update(
    app: AppHandle,
    state: State<'_, AppState>,
    asset_api_url: String,
    asset_name: String,
) -> Result<String, String> {
    let token = keystore::get_github_token(&state.app_data_dir);
    let cache_dir = app.path().app_cache_dir().ok();
    download_and_launch_update(
        &asset_api_url,
        &asset_name,
        token.as_deref(),
        cache_dir.as_deref(),
    )
    .await
}

#[tauri::command]
pub fn get_app_version() -> String {
    env!("CARGO_PKG_VERSION").to_string()
}

#[tauri::command]
pub fn open_external_url(app: AppHandle, url: String) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;

    let trimmed = url.trim();
    let full = if trimmed.to_lowercase().starts_with("http://")
        || trimmed.to_lowercase().starts_with("https://")
    {
        trimmed.to_string()
    } else if trimmed.contains("://") {
        return Err("Поддерживаются только ссылки http:// и https://".into());
    } else {
        format!("https://{trimmed}")
    };

    if app.opener().open_url(&full, None::<&str>).is_ok() {
        return Ok(());
    }

    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("rundll32")
            .args(["url.dll,FileProtocolHandler", &full])
            .spawn()
            .map_err(|e| format!("Не удалось открыть браузер: {e}"))?;
        return Ok(());
    }

    #[cfg(not(target_os = "windows"))]
    Err("Не удалось открыть ссылку во внешнем браузере".into())
}

#[tauri::command]
pub async fn check_urls_status(inputs: Vec<UrlCheckInput>) -> Result<Vec<UrlCheckResult>, String> {
    check_urls_batch(inputs).await
}
