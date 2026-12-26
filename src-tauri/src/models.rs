use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Vault {
    pub schema_version: u32,
    pub updated_at: i64,
    pub sections: Vec<Section>,
    pub entries: Vec<Entry>,
}

impl Vault {
    pub fn empty() -> Self {
        let now = Utc::now().timestamp_millis();
        Self {
            schema_version: 1,
            updated_at: now,
            sections: vec![Section {
                id: Uuid::new_v4().to_string(),
                name: "Общие".to_string(),
                sort_order: 0,
                updated_at: now,
                deleted_at: None,
            }],
            entries: Vec::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Section {
    pub id: String,
    pub name: String,
    pub sort_order: i32,
    pub updated_at: i64,
    pub deleted_at: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PasswordHistoryItem {
    pub password: String,
    pub changed_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    pub id: String,
    pub section_id: String,
    pub title: String,
    pub login: String,
    pub password: String,
    pub url: String,
    pub email: String,
    pub notes: String,
    #[serde(default)]
    pub favorite: bool,
    #[serde(default)]
    pub tags: Vec<String>,
    #[serde(default)]
    pub sort_order: i32,
    #[serde(default)]
    pub history: Vec<PasswordHistoryItem>,
    pub created_at: i64,
    pub updated_at: i64,
    pub deleted_at: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum SyncMode {
    None,
    YandexWebDav,
    LocalFolder,
}

impl Default for SyncMode {
    fn default() -> Self {
        Self::None
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncSettings {
    pub mode: SyncMode,
    pub webdav_url: String,
    pub webdav_username: String,
    pub remote_folder: String,
    pub remote_filename: String,
    pub local_folder_path: String,
    pub auto_sync_interval_sec: u64,
}

impl Default for SyncSettings {
    fn default() -> Self {
        Self {
            mode: SyncMode::None,
            webdav_url: "https://webdav.yandex.ru".to_string(),
            webdav_username: String::new(),
            remote_folder: "PassKeeper".to_string(),
            remote_filename: "vault.pkv".to_string(),
            local_folder_path: String::new(),
            auto_sync_interval_sec: 60,
        }
    }
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    pub sync: SyncSettings,
    pub auto_lock_minutes: u32,
    pub clipboard_clear_seconds: u32,
    pub theme: String,
    pub biometric_enabled: bool,
    #[serde(default = "default_true")]
    pub biometric_auto_prompt: bool,
    pub last_remote_etag: Option<String>,
    pub last_sync_at: Option<i64>,
    pub github_repo: String,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            sync: SyncSettings::default(),
            auto_lock_minutes: 5,
            clipboard_clear_seconds: 20,
            theme: "system".to_string(),
            biometric_enabled: false,
            biometric_auto_prompt: true,
            last_remote_etag: None,
            last_sync_at: None,
            github_repo: "konst252/passkeeper".to_string(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncSettingsPublic {
    pub mode: SyncMode,
    pub webdav_url: String,
    pub webdav_username: String,
    pub has_webdav_password: bool,
    pub remote_folder: String,
    pub remote_filename: String,
    pub local_folder_path: String,
    pub auto_sync_interval_sec: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSettingsPublic {
    pub sync: SyncSettingsPublic,
    pub auto_lock_minutes: u32,
    pub clipboard_clear_seconds: u32,
    pub theme: String,
    pub biometric_enabled: bool,
    pub biometric_auto_prompt: bool,
    pub last_sync_at: Option<i64>,
    pub github_repo: String,
    pub has_github_token: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncResult {
    pub status: String,
    pub message: String,
    pub synced_at: i64,
    pub merged: bool,
    pub uploaded: bool,
    pub downloaded: bool,
    pub vault: Option<Vault>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupInfo {
    pub filename: String,
    pub created_at: String,
    pub size_bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VaultStatus {
    pub exists: bool,
    pub unlocked: bool,
    pub has_biometric_secret: bool,
    pub vault_path: String,
    pub settings: AppSettingsPublic,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInfo {
    pub current_version: String,
    pub latest_version: String,
    pub update_available: bool,
    pub release_name: String,
    pub release_notes: String,
    pub published_at: String,
    pub html_url: String,
    pub asset_name: Option<String>,
    pub asset_api_url: Option<String>,
    pub asset_size: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportSummary {
    pub sections_added: usize,
    pub entries_added: usize,
    pub vault: Vault,
}

pub fn format_utc_timestamp(ts: DateTime<Utc>) -> String {
    ts.format("%Y-%m-%d_%H-%M-%S").to_string()
}
