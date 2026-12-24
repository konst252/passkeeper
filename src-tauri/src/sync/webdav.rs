use reqwest::{header, Client, Method, StatusCode};
use std::time::Duration;

use crate::sync::{RemoteMeta, SyncError};

pub struct WebDavClient {
    client: Client,
    base_url: String,
    username: String,
    password: String,
    folder: String,
    filename: String,
}

impl WebDavClient {
    pub fn new(
        base_url: &str,
        username: &str,
        password: &str,
        folder: &str,
        filename: &str,
    ) -> Result<Self, SyncError> {
        let base_url = base_url.trim().trim_end_matches('/').to_string();
        if base_url.is_empty() {
            return Err(SyncError::Config("Не указан адрес WebDAV".into()));
        }
        if username.trim().is_empty() || password.is_empty() {
            return Err(SyncError::Config(
                "Укажите логин Яндекс и пароль приложения WebDAV".into(),
            ));
        }

        let client = Client::builder()
            .timeout(Duration::from_secs(25))
            .connect_timeout(Duration::from_secs(10))
            .user_agent("PassKeeper/0.1")
            .build()
            .map_err(|e| SyncError::Network(e.to_string()))?;

        let folder = folder
            .trim()
            .trim_matches('/')
            .to_string();
        let filename = filename.trim().trim_start_matches('/').to_string();
        if filename.is_empty() {
            return Err(SyncError::Config("Не указано имя файла базы".into()));
        }

        Ok(Self {
            client,
            base_url,
            username: username.trim().to_string(),
            password: password.to_string(),
            folder,
            filename,
        })
    }

    fn folder_url(&self) -> String {
        if self.folder.is_empty() {
            format!("{}/", self.base_url)
        } else {
            format!("{}/{}/", self.base_url, encode_path(&self.folder))
        }
    }

    fn file_url(&self, name: &str) -> String {
        if self.folder.is_empty() {
            format!("{}/{}", self.base_url, encode_path(name))
        } else {
            format!(
                "{}/{}/{}",
                self.base_url,
                encode_path(&self.folder),
                encode_path(name)
            )
        }
    }

    pub async fn ensure_folder(&self) -> Result<(), SyncError> {
        if self.folder.is_empty() {
            return Ok(());
        }
        let mkcol = Method::from_bytes(b"MKCOL").map_err(|e| SyncError::Config(e.to_string()))?;
        let resp = self
            .client
            .request(mkcol, self.folder_url())
            .basic_auth(&self.username, Some(&self.password))
            .send()
            .await
            .map_err(|e| SyncError::Network(e.to_string()))?;

        match resp.status() {
            StatusCode::CREATED | StatusCode::METHOD_NOT_ALLOWED | StatusCode::OK => Ok(()),
            StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN => Err(SyncError::Unauthorized),
            code if code.is_success() => Ok(()),
            code => {
                // Yandex Disk may return 409 if intermediate folders don't exist
                if code == StatusCode::CONFLICT {
                    let mut accum = String::new();
                    for part in self.folder.split('/').filter(|p| !p.is_empty()) {
                        if !accum.is_empty() {
                            accum.push('/');
                        }
                        accum.push_str(part);
                        let sub_url = format!("{}/{}/", self.base_url, encode_path(&accum));
                        let m = Method::from_bytes(b"MKCOL")
                            .map_err(|e| SyncError::Config(e.to_string()))?;
                        let r = self
                            .client
                            .request(m, sub_url)
                            .basic_auth(&self.username, Some(&self.password))
                            .send()
                            .await
                            .map_err(|e| SyncError::Network(e.to_string()))?;
                        if r.status() == StatusCode::UNAUTHORIZED
                            || r.status() == StatusCode::FORBIDDEN
                        {
                            return Err(SyncError::Unauthorized);
                        }
                    }
                    Ok(())
                } else {
                    Err(SyncError::Network(format!(
                        "Не удалось создать папку на Яндекс.Диске (HTTP {code})"
                    )))
                }
            }
        }
    }

    pub async fn test_connection(&self) -> Result<(), SyncError> {
        let resp = self
            .client
            .request(Method::HEAD, format!("{}/", self.base_url))
            .basic_auth(&self.username, Some(&self.password))
            .send()
            .await
            .map_err(|e| SyncError::Network(e.to_string()))?;

        match resp.status() {
            StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN => Err(SyncError::Unauthorized),
            code if code.is_success() || code == StatusCode::METHOD_NOT_ALLOWED => {
                self.ensure_folder().await
            }
            code => Err(SyncError::Network(format!("HTTP {code}"))),
        }
    }

    pub async fn remote_metadata(&self) -> Result<Option<RemoteMeta>, SyncError> {
        let resp = self
            .client
            .head(self.file_url(&self.filename))
            .basic_auth(&self.username, Some(&self.password))
            .send()
            .await
            .map_err(|e| SyncError::Network(e.to_string()))?;

        match resp.status() {
            StatusCode::NOT_FOUND => Ok(None),
            StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN => Err(SyncError::Unauthorized),
            code if code.is_success() => {
                let etag = resp
                    .headers()
                    .get(header::ETAG)
                    .and_then(|v| v.to_str().ok())
                    .map(|s| s.to_string())
                    .or_else(|| {
                        resp.headers()
                            .get(header::LAST_MODIFIED)
                            .and_then(|v| v.to_str().ok())
                            .map(|s| s.to_string())
                    });
                let size = resp
                    .headers()
                    .get(header::CONTENT_LENGTH)
                    .and_then(|v| v.to_str().ok())
                    .and_then(|s| s.parse::<u64>().ok());
                Ok(Some(RemoteMeta { etag, size }))
            }
            code => Err(SyncError::Network(format!("Ошибка HEAD (HTTP {code})"))),
        }
    }

    pub async fn download(&self) -> Result<(Vec<u8>, RemoteMeta), SyncError> {
        let resp = self
            .client
            .get(self.file_url(&self.filename))
            .basic_auth(&self.username, Some(&self.password))
            .send()
            .await
            .map_err(|e| SyncError::Network(e.to_string()))?;

        match resp.status() {
            StatusCode::NOT_FOUND => Err(SyncError::NotFound),
            StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN => Err(SyncError::Unauthorized),
            code if code.is_success() => {
                let etag = resp
                    .headers()
                    .get(header::ETAG)
                    .and_then(|v| v.to_str().ok())
                    .map(|s| s.to_string())
                    .or_else(|| {
                        resp.headers()
                            .get(header::LAST_MODIFIED)
                            .and_then(|v| v.to_str().ok())
                            .map(|s| s.to_string())
                    });
                let bytes = resp
                    .bytes()
                    .await
                    .map_err(|e| SyncError::Network(e.to_string()))?
                    .to_vec();
                let size = Some(bytes.len() as u64);
                Ok((bytes, RemoteMeta { etag, size }))
            }
            code => Err(SyncError::Network(format!("Ошибка загрузки (HTTP {code})"))),
        }
    }

    /// Atomic WebDAV upload: PUT .tmp -> MOVE current to .bak -> MOVE .tmp to target.
    pub async fn upload_atomic(&self, data: &[u8]) -> Result<RemoteMeta, SyncError> {
        self.ensure_folder().await?;

        let tmp_name = format!("{}.tmp", self.filename);
        let bak_name = format!("{}.bak", self.filename);
        let target_url = self.file_url(&self.filename);
        let tmp_url = self.file_url(&tmp_name);
        let bak_url = self.file_url(&bak_name);

        // 1. Upload temporary file
        let put_resp = self
            .client
            .put(&tmp_url)
            .basic_auth(&self.username, Some(&self.password))
            .header(header::CONTENT_TYPE, "application/octet-stream")
            .body(data.to_vec())
            .send()
            .await
            .map_err(|e| SyncError::Network(e.to_string()))?;

        match put_resp.status() {
            StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN => {
                return Err(SyncError::Unauthorized)
            }
            code if !code.is_success() => {
                return Err(SyncError::Network(format!(
                    "Ошибка выгрузки .tmp (HTTP {code})"
                )));
            }
            _ => {}
        }

        // 2. Best-effort backup of previous remote version
        let move_method = Method::from_bytes(b"MOVE").map_err(|e| SyncError::Config(e.to_string()))?;
        let _ = self
            .client
            .request(move_method.clone(), &target_url)
            .basic_auth(&self.username, Some(&self.password))
            .header("Destination", &bak_url)
            .header("Overwrite", "T")
            .send()
            .await;

        // 3. Move .tmp -> target
        let mv_resp = self
            .client
            .request(move_method, &tmp_url)
            .basic_auth(&self.username, Some(&self.password))
            .header("Destination", &target_url)
            .header("Overwrite", "T")
            .send()
            .await
            .map_err(|e| SyncError::Network(e.to_string()))?;

        if mv_resp.status() == StatusCode::UNAUTHORIZED
            || mv_resp.status() == StatusCode::FORBIDDEN
        {
            return Err(SyncError::Unauthorized);
        }
        if !mv_resp.status().is_success() {
            // Fallback direct PUT if server rejected MOVE
            let direct = self
                .client
                .put(&target_url)
                .basic_auth(&self.username, Some(&self.password))
                .header(header::CONTENT_TYPE, "application/octet-stream")
                .body(data.to_vec())
                .send()
                .await
                .map_err(|e| SyncError::Network(e.to_string()))?;
            if !direct.status().is_success() {
                return Err(SyncError::Network(format!(
                    "Ошибка сохранения файла на Яндекс.Диск (HTTP {})",
                    direct.status()
                )));
            }
        }

        // 4. Refresh ETag metadata
        Ok(self
            .remote_metadata()
            .await?
            .unwrap_or(RemoteMeta {
                etag: None,
                size: Some(data.len() as u64),
            }))
    }
}

fn encode_path(path: &str) -> String {
    path.split('/')
        .map(|seg| {
            let mut out = String::new();
            for b in seg.bytes() {
                if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') {
                    out.push(b as char);
                } else {
                    out.push_str(&format!("%{b:02X}"));
                }
            }
            out
        })
        .collect::<Vec<_>>()
        .join("/")
}
