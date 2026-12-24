use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};

use rand::{rngs::OsRng, RngCore};

use crate::crypto::{open_bytes, seal_bytes};

const KEY_WEBDAV_PASSWORD: &str = "webdav_password";
const KEY_GITHUB_TOKEN: &str = "github_token";
const KEY_BIOMETRIC_MASTER: &str = "biometric_master_password";

#[cfg(target_os = "windows")]
const SERVICE_NAME: &str = "com.konst252.passkeeper";

pub fn get_webdav_password(app_data_dir: &Path) -> Option<String> {
    get_secret(app_data_dir, KEY_WEBDAV_PASSWORD)
}

pub fn set_webdav_password(app_data_dir: &Path, value: &str) -> Result<(), String> {
    set_secret(app_data_dir, KEY_WEBDAV_PASSWORD, value)
}

pub fn get_github_token(app_data_dir: &Path) -> Option<String> {
    get_secret(app_data_dir, KEY_GITHUB_TOKEN)
}

pub fn set_github_token(app_data_dir: &Path, value: &str) -> Result<(), String> {
    set_secret(app_data_dir, KEY_GITHUB_TOKEN, value)
}

pub fn get_biometric_master(app_data_dir: &Path) -> Option<String> {
    get_secret(app_data_dir, KEY_BIOMETRIC_MASTER)
}

pub fn set_biometric_master(app_data_dir: &Path, value: &str) -> Result<(), String> {
    set_secret(app_data_dir, KEY_BIOMETRIC_MASTER, value)
}

pub fn clear_biometric_master(app_data_dir: &Path) -> Result<(), String> {
    delete_secret(app_data_dir, KEY_BIOMETRIC_MASTER)
}

#[cfg(target_os = "windows")]
fn get_secret(app_data_dir: &Path, name: &str) -> Option<String> {
    if let Ok(entry) = keyring::Entry::new(SERVICE_NAME, name) {
        if let Ok(pw) = entry.get_password() {
            if !pw.is_empty() {
                return Some(pw);
            }
        }
    }
    get_file_secret(app_data_dir, name)
}

#[cfg(target_os = "windows")]
fn set_secret(app_data_dir: &Path, name: &str, value: &str) -> Result<(), String> {
    if value.is_empty() {
        return delete_secret(app_data_dir, name);
    }
    if let Ok(entry) = keyring::Entry::new(SERVICE_NAME, name) {
        if entry.set_password(value).is_ok() {
            return Ok(());
        }
    }
    set_file_secret(app_data_dir, name, value)
}

#[cfg(target_os = "windows")]
fn delete_secret(app_data_dir: &Path, name: &str) -> Result<(), String> {
    if let Ok(entry) = keyring::Entry::new(SERVICE_NAME, name) {
        let _ = entry.delete_credential();
    }
    delete_file_secret(app_data_dir, name)
}

#[cfg(not(target_os = "windows"))]
fn get_secret(app_data_dir: &Path, name: &str) -> Option<String> {
    get_file_secret(app_data_dir, name)
}

#[cfg(not(target_os = "windows"))]
fn set_secret(app_data_dir: &Path, name: &str, value: &str) -> Result<(), String> {
    if value.is_empty() {
        return delete_secret(app_data_dir, name);
    }
    set_file_secret(app_data_dir, name, value)
}

#[cfg(not(target_os = "windows"))]
fn delete_secret(app_data_dir: &Path, name: &str) -> Result<(), String> {
    delete_file_secret(app_data_dir, name)
}

// App-private encrypted secret store (used on Android sandboxed storage and as fallback)
fn key_file(app_data_dir: &Path) -> PathBuf {
    app_data_dir.join(".device.key")
}

fn store_file(app_data_dir: &Path) -> PathBuf {
    app_data_dir.join(".secrets.enc")
}

fn load_or_create_device_key(app_data_dir: &Path) -> Result<[u8; 32], String> {
    let kf = key_file(app_data_dir);
    if kf.exists() {
        let bytes = fs::read(&kf).map_err(|e| e.to_string())?;
        if bytes.len() == 32 {
            let mut key = [0u8; 32];
            key.copy_from_slice(&bytes);
            return Ok(key);
        }
    }
    fs::create_dir_all(app_data_dir).map_err(|e| e.to_string())?;
    let mut key = [0u8; 32];
    OsRng.fill_bytes(&mut key);
    fs::write(&kf, key).map_err(|e| e.to_string())?;
    Ok(key)
}

fn load_store(app_data_dir: &Path) -> HashMap<String, String> {
    let sf = store_file(app_data_dir);
    if !sf.exists() {
        return HashMap::new();
    }
    let Ok(key) = load_or_create_device_key(app_data_dir) else {
        return HashMap::new();
    };
    let Ok(sealed) = fs::read(&sf) else {
        return HashMap::new();
    };
    let Ok(plain) = open_bytes(&sealed, &key) else {
        return HashMap::new();
    };
    serde_json::from_slice(&plain).unwrap_or_default()
}

fn save_store(app_data_dir: &Path, map: &HashMap<String, String>) -> Result<(), String> {
    let key = load_or_create_device_key(app_data_dir)?;
    let plain = serde_json::to_vec(map).map_err(|e| e.to_string())?;
    let sealed = seal_bytes(&plain, &key).map_err(|e| e.to_string())?;
    fs::write(store_file(app_data_dir), sealed).map_err(|e| e.to_string())
}

fn get_file_secret(app_data_dir: &Path, name: &str) -> Option<String> {
    load_store(app_data_dir)
        .get(name)
        .cloned()
        .filter(|s| !s.is_empty())
}

fn set_file_secret(app_data_dir: &Path, name: &str, value: &str) -> Result<(), String> {
    let mut map = load_store(app_data_dir);
    map.insert(name.to_string(), value.to_string());
    save_store(app_data_dir, &map)
}

fn delete_file_secret(app_data_dir: &Path, name: &str) -> Result<(), String> {
    let mut map = load_store(app_data_dir);
    if map.remove(name).is_some() {
        save_store(app_data_dir, &map)?;
    }
    Ok(())
}
