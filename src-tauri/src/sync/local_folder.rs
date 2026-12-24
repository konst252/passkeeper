use std::fs;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

use crate::sync::{RemoteMeta, SyncError};

fn target_path(folder: &str, filename: &str) -> Result<PathBuf, SyncError> {
    if folder.trim().is_empty() {
        return Err(SyncError::Config("Не выбрана локальная папка облака".into()));
    }
    let name = if filename.trim().is_empty() {
        "vault.pkv"
    } else {
        filename.trim()
    };
    Ok(Path::new(folder.trim()).join(name))
}

pub fn test_folder(folder: &str) -> Result<(), SyncError> {
    if folder.trim().is_empty() {
        return Err(SyncError::Config("Не выбрана локальная папка облака".into()));
    }
    let p = Path::new(folder.trim());
    fs::create_dir_all(p).map_err(|e| SyncError::Io(format!("Папка недоступна: {e}")))?;
    Ok(())
}

pub fn remote_metadata(folder: &str, filename: &str) -> Result<Option<RemoteMeta>, SyncError> {
    let path = target_path(folder, filename)?;
    if !path.exists() {
        return Ok(None);
    }
    let meta = fs::metadata(&path).map_err(|e| SyncError::Io(e.to_string()))?;
    let mtime = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| format!("{}:{}", d.as_secs(), meta.len()));
    Ok(Some(RemoteMeta {
        etag: mtime,
        size: Some(meta.len()),
    }))
}

pub fn download(folder: &str, filename: &str) -> Result<(Vec<u8>, RemoteMeta), SyncError> {
    let path = target_path(folder, filename)?;
    if !path.exists() {
        return Err(SyncError::NotFound);
    }
    let bytes = fs::read(&path).map_err(|e| SyncError::Io(e.to_string()))?;
    let meta = remote_metadata(folder, filename)?.unwrap_or(RemoteMeta {
        etag: None,
        size: Some(bytes.len() as u64),
    });
    Ok((bytes, meta))
}

pub fn upload_atomic(folder: &str, filename: &str, data: &[u8]) -> Result<RemoteMeta, SyncError> {
    let path = target_path(folder, filename)?;
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| SyncError::Io(e.to_string()))?;
    }
    let tmp = path.with_extension("pkv.tmp");
    let bak = path.with_extension("pkv.bak");
    fs::write(&tmp, data).map_err(|e| SyncError::Io(e.to_string()))?;
    if path.exists() {
        let _ = fs::copy(&path, &bak);
    }
    fs::rename(&tmp, &path).map_err(|e| SyncError::Io(e.to_string()))?;
    Ok(remote_metadata(folder, filename)?.unwrap_or(RemoteMeta {
        etag: None,
        size: Some(data.len() as u64),
    }))
}
