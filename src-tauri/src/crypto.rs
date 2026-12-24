use aes_gcm::{
    aead::{Aead, KeyInit},
    Aes256Gcm, Nonce,
};
use argon2::{Algorithm, Argon2, Params, Version};
use base64::{engine::general_purpose::STANDARD as B64, Engine};
use rand::{rngs::OsRng, RngCore};
use serde::{Deserialize, Serialize};
use thiserror::Error;
use zeroize::Zeroize;

use crate::models::Vault;

pub const MAGIC: &str = "PKV1";
pub const FORMAT_VERSION: u32 = 1;
const ARGON2_M_KIB: u32 = 65536; // 64 MiB
const ARGON2_T_COST: u32 = 3;
const ARGON2_PARALLELISM: u32 = 1;
const SALT_LEN: usize = 16;
const NONCE_LEN: usize = 12;

#[derive(Debug, Error)]
pub enum CryptoError {
    #[error("Неверный формат файла базы")]
    InvalidFormat,
    #[error("Неподдерживаемая версия формата базы: {0}")]
    UnsupportedVersion(u32),
    #[error("Неверный мастер-пароль или повреждённый файл базы")]
    DecryptionFailed,
    #[error("Ошибка шифрования: {0}")]
    EncryptionFailed(String),
    #[error("Ошибка сериализации: {0}")]
    Serialization(String),
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct KdfParams {
    alg: String,
    m_kib: u32,
    t: u32,
    p: u32,
    salt_b64: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct CipherParams {
    alg: String,
    nonce_b64: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct VaultEnvelope {
    magic: String,
    version: u32,
    kdf: KdfParams,
    cipher: CipherParams,
    ciphertext_b64: String,
}

fn derive_key(
    password: &str,
    salt: &[u8],
    m_kib: u32,
    t_cost: u32,
    parallelism: u32,
) -> Result<[u8; 32], CryptoError> {
    let params = Params::new(m_kib, t_cost, parallelism, Some(32))
        .map_err(|e| CryptoError::EncryptionFailed(e.to_string()))?;
    let argon2 = Argon2::new(Algorithm::Argon2id, Version::V0x13, params);
    let mut key = [0u8; 32];
    argon2
        .hash_password_into(password.as_bytes(), salt, &mut key)
        .map_err(|e| CryptoError::EncryptionFailed(e.to_string()))?;
    Ok(key)
}

pub fn encrypt_vault(vault: &Vault, master_password: &str) -> Result<Vec<u8>, CryptoError> {
    let mut plaintext = serde_json::to_vec(vault)
        .map_err(|e| CryptoError::Serialization(e.to_string()))?;

    let mut salt = [0u8; SALT_LEN];
    let mut nonce_bytes = [0u8; NONCE_LEN];
    OsRng.fill_bytes(&mut salt);
    OsRng.fill_bytes(&mut nonce_bytes);

    let mut key = derive_key(
        master_password,
        &salt,
        ARGON2_M_KIB,
        ARGON2_T_COST,
        ARGON2_PARALLELISM,
    )?;

    let cipher = Aes256Gcm::new_from_slice(&key)
        .map_err(|e| CryptoError::EncryptionFailed(e.to_string()))?;
    let nonce = Nonce::from_slice(&nonce_bytes);
    let ciphertext = cipher
        .encrypt(nonce, plaintext.as_ref())
        .map_err(|e| CryptoError::EncryptionFailed(e.to_string()))?;

    key.zeroize();
    plaintext.zeroize();

    let envelope = VaultEnvelope {
        magic: MAGIC.to_string(),
        version: FORMAT_VERSION,
        kdf: KdfParams {
            alg: "argon2id".to_string(),
            m_kib: ARGON2_M_KIB,
            t: ARGON2_T_COST,
            p: ARGON2_PARALLELISM,
            salt_b64: B64.encode(salt),
        },
        cipher: CipherParams {
            alg: "aes-256-gcm".to_string(),
            nonce_b64: B64.encode(nonce_bytes),
        },
        ciphertext_b64: B64.encode(ciphertext),
    };

    serde_json::to_vec(&envelope).map_err(|e| CryptoError::Serialization(e.to_string()))
}

pub fn decrypt_vault(data: &[u8], master_password: &str) -> Result<Vault, CryptoError> {
    let envelope: VaultEnvelope =
        serde_json::from_slice(data).map_err(|_| CryptoError::InvalidFormat)?;

    if envelope.magic != MAGIC {
        return Err(CryptoError::InvalidFormat);
    }
    if envelope.version != FORMAT_VERSION {
        return Err(CryptoError::UnsupportedVersion(envelope.version));
    }
    if envelope.kdf.alg != "argon2id" || envelope.cipher.alg != "aes-256-gcm" {
        return Err(CryptoError::InvalidFormat);
    }

    let salt = B64
        .decode(&envelope.kdf.salt_b64)
        .map_err(|_| CryptoError::InvalidFormat)?;
    let nonce_bytes = B64
        .decode(&envelope.cipher.nonce_b64)
        .map_err(|_| CryptoError::InvalidFormat)?;
    let ciphertext = B64
        .decode(&envelope.ciphertext_b64)
        .map_err(|_| CryptoError::InvalidFormat)?;

    if nonce_bytes.len() != NONCE_LEN {
        return Err(CryptoError::InvalidFormat);
    }

    // Clamp parameters to prevent malicious DoS envelope values
    if envelope.kdf.m_kib > 524_288 || envelope.kdf.t > 16 || envelope.kdf.p > 8 {
        return Err(CryptoError::InvalidFormat);
    }

    let mut key = derive_key(
        master_password,
        &salt,
        envelope.kdf.m_kib,
        envelope.kdf.t,
        envelope.kdf.p,
    )?;

    let cipher = Aes256Gcm::new_from_slice(&key)
        .map_err(|_| CryptoError::DecryptionFailed)?;
    let nonce = Nonce::from_slice(&nonce_bytes);
    let mut plaintext = cipher
        .decrypt(nonce, ciphertext.as_ref())
        .map_err(|_| {
            key.zeroize();
            CryptoError::DecryptionFailed
        })?;

    key.zeroize();

    let vault_res = serde_json::from_slice::<Vault>(&plaintext)
        .map_err(|e| CryptoError::Serialization(e.to_string()));
    plaintext.zeroize();
    vault_res
}

/// Lightweight encryption for device-local secrets (e.g., Android fallback keystore).
pub fn seal_bytes(plaintext: &[u8], secret_key: &[u8; 32]) -> Result<Vec<u8>, CryptoError> {
    let mut nonce_bytes = [0u8; NONCE_LEN];
    OsRng.fill_bytes(&mut nonce_bytes);
    let cipher = Aes256Gcm::new_from_slice(secret_key)
        .map_err(|e| CryptoError::EncryptionFailed(e.to_string()))?;
    let ct = cipher
        .encrypt(Nonce::from_slice(&nonce_bytes), plaintext)
        .map_err(|e| CryptoError::EncryptionFailed(e.to_string()))?;
    let mut out = Vec::with_capacity(NONCE_LEN + ct.len());
    out.extend_from_slice(&nonce_bytes);
    out.extend_from_slice(&ct);
    Ok(out)
}

pub fn open_bytes(sealed: &[u8], secret_key: &[u8; 32]) -> Result<Vec<u8>, CryptoError> {
    if sealed.len() < NONCE_LEN + 16 {
        return Err(CryptoError::InvalidFormat);
    }
    let (nonce_bytes, ct) = sealed.split_at(NONCE_LEN);
    let cipher = Aes256Gcm::new_from_slice(secret_key)
        .map_err(|_| CryptoError::DecryptionFailed)?;
    cipher
        .decrypt(Nonce::from_slice(nonce_bytes), ct)
        .map_err(|_| CryptoError::DecryptionFailed)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::Entry;

    #[test]
    fn round_trip_encrypt_decrypt() {
        let mut vault = Vault::empty();
        let section_id = vault.sections[0].id.clone();
        vault.entries.push(Entry {
            id: "entry-1".into(),
            section_id,
            title: "Форум Тест".into(),
            login: "user_тест".into(),
            password: "S3cr3t!Пароль".into(),
            url: "https://example.com".into(),
            email: "test@example.com".into(),
            notes: "Комментарий с кириллицей".into(),
            favorite: true,
            tags: vec!["работа".into()],
            sort_order: 0,
            history: vec![],
            created_at: 1000,
            updated_at: 1000,
            deleted_at: None,
        });

        let encrypted = encrypt_vault(&vault, "MyMasterPass123!").expect("encrypt");
        let encrypted2 = encrypt_vault(&vault, "MyMasterPass123!").expect("encrypt2");
        assert_ne!(encrypted, encrypted2, "salt/nonce must differ every save");

        let decrypted = decrypt_vault(&encrypted, "MyMasterPass123!").expect("decrypt");
        assert_eq!(decrypted, vault);
    }

    #[test]
    fn wrong_password_fails() {
        let vault = Vault::empty();
        let encrypted = encrypt_vault(&vault, "CorrectPass").expect("encrypt");
        let err = decrypt_vault(&encrypted, "WrongPass").unwrap_err();
        assert!(matches!(err, CryptoError::DecryptionFailed));
    }

    #[test]
    fn tampered_ciphertext_fails() {
        let vault = Vault::empty();
        let encrypted = encrypt_vault(&vault, "CorrectPass").expect("encrypt");
        let mut env: VaultEnvelope = serde_json::from_slice(&encrypted).unwrap();
        let mut ct = B64.decode(&env.ciphertext_b64).unwrap();
        ct[0] ^= 0x01;
        env.ciphertext_b64 = B64.encode(ct);
        let tampered = serde_json::to_vec(&env).unwrap();
        let err = decrypt_vault(&tampered, "CorrectPass").unwrap_err();
        assert!(matches!(err, CryptoError::DecryptionFailed));
    }
}
