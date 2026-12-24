use std::fs;
use std::path::{Path, PathBuf};

use chrono::Utc;

use crate::models::{format_utc_timestamp, BackupInfo};

const MAX_BACKUPS: usize = 20;

pub fn backups_dir(app_data_dir: &Path) -> PathBuf {
    app_data_dir.join("backups")
}

pub fn save_backup(app_data_dir: &Path, encrypted_bytes: &[u8]) -> Result<(), String> {
    let dir = backups_dir(app_data_dir);
    fs::create_dir_all(&dir).map_err(|e| format!("Не удалось создать папку бэкапов: {e}"))?;

    let stamp = format_utc_timestamp(Utc::now());
    let mut path = dir.join(format!("vault_{stamp}.pkv"));
    if path.exists() {
        let ms = Utc::now().timestamp_subsec_millis();
        path = dir.join(format!("vault_{stamp}_{ms:03}.pkv"));
    }

    fs::write(&path, encrypted_bytes).map_err(|e| format!("Не удалось записать бэкап: {e}"))?;
    prune_old_backups(&dir)?;
    Ok(())
}

fn prune_old_backups(dir: &Path) -> Result<(), String> {
    let mut files: Vec<(String, PathBuf)> = fs::read_dir(dir)
        .map_err(|e| e.to_string())?
        .filter_map(|e| e.ok())
        .filter_map(|e| {
            let p = e.path();
            if p.extension().and_then(|s| s.to_str()) == Some("pkv") {
                let name = p.file_name()?.to_string_lossy().to_string();
                Some((name, p))
            } else {
                None
            }
        })
        .collect();

    files.sort_by(|a, b| b.0.cmp(&a.0));
    for (_, path) in files.into_iter().skip(MAX_BACKUPS) {
        let _ = fs::remove_file(path);
    }
    Ok(())
}

pub fn list_backups(app_data_dir: &Path) -> Result<Vec<BackupInfo>, String> {
    let dir = backups_dir(app_data_dir);
    if !dir.exists() {
        return Ok(Vec::new());
    }
    let mut items = Vec::new();
    for entry in fs::read_dir(&dir).map_err(|e| e.to_string())?.flatten() {
        let path = entry.path();
        if path.extension().and_then(|s| s.to_str()) == Some("pkv") {
            let meta = fs::metadata(&path).map_err(|e| e.to_string())?;
            let filename = path
                .file_name()
                .unwrap_or_default()
                .to_string_lossy()
                .to_string();
            let created_at = meta
                .modified()
                .ok()
                .map(|t| {
                    let dt: chrono::DateTime<Utc> = t.into();
                    dt.to_rfc3339()
                })
                .unwrap_or_default();
            items.push(BackupInfo {
                filename,
                created_at,
                size_bytes: meta.len(),
            });
        }
    }
    items.sort_by(|a, b| b.filename.cmp(&a.filename));
    Ok(items)
}

pub fn read_backup(app_data_dir: &Path, filename: &str) -> Result<Vec<u8>, String> {
    if filename.contains('/') || filename.contains('\\') || filename.contains("..") {
        return Err("Недопустимое имя файла резервной копии".into());
    }
    let path = backups_dir(app_data_dir).join(filename);
    fs::read(path).map_err(|e| format!("Не удалось прочитать бэкап: {e}"))
}
