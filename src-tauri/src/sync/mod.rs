pub mod local_folder;
pub mod webdav;

use thiserror::Error;

#[derive(Debug, Clone)]
pub struct RemoteMeta {
    pub etag: Option<String>,
    pub size: Option<u64>,
}

#[derive(Debug, Error)]
pub enum SyncError {
    #[error("Ошибка авторизации: проверьте логин и пароль приложения Яндекс.Диска")]
    Unauthorized,
    #[error("Сетевая ошибка: {0}")]
    Network(String),
    #[error("Ошибка файловой системы: {0}")]
    Io(String),
    #[error("Некорректные настройки синхронизации: {0}")]
    Config(String),
    #[error("Удалённый файл не найден")]
    NotFound,
}
