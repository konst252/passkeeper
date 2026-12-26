import { invoke } from "@tauri-apps/api/core";
import { writeText, clear } from "@tauri-apps/plugin-clipboard-manager";
import { open, save } from "@tauri-apps/plugin-dialog";
import { openUrl } from "@tauri-apps/plugin-opener";
import { authenticate, checkStatus } from "@tauri-apps/plugin-biometric";

import type {
  AppSettingsPublic,
  BackupInfo,
  ImportSummary,
  SyncMode,
  SyncResult,
  UpdateInfo,
  UrlCheckInput,
  UrlCheckResult,
  Vault,
  VaultStatus,
} from "../types/vault";

export const api = {
  getStatus: () => invoke<VaultStatus>("get_status"),
  getCurrentVault: () => invoke<Vault | null>("get_current_vault"),
  createVault: (masterPassword: string) =>
    invoke<Vault>("create_vault", { masterPassword }),
  unlockVault: (masterPassword: string) =>
    invoke<Vault>("unlock_vault", { masterPassword }),
  unlockWithBiometric: () => invoke<Vault>("unlock_with_biometric"),
  setBiometricEnabled: (enabled: boolean) =>
    invoke<AppSettingsPublic>("set_biometric_enabled", { enabled }),
  setBiometricAutoPrompt: (enabled: boolean) =>
    invoke<AppSettingsPublic>("set_biometric_auto_prompt", { enabled }),
  lockVault: () => invoke<void>("lock_vault"),
  saveVault: (vault: Vault) => invoke<Vault>("save_vault", { vault }),
  changeMasterPassword: (currentPassword: string, newPassword: string) =>
    invoke<void>("change_master_password", { currentPassword, newPassword }),
  updateSettings: (params: {
    mode: SyncMode;
    webdavUrl: string;
    webdavUsername: string;
    webdavPassword?: string;
    remoteFolder: string;
    remoteFilename: string;
    localFolderPath: string;
    autoSyncIntervalSec: number;
    autoLockMinutes: number;
    clipboardClearSeconds: number;
    theme: string;
    githubRepo: string;
    githubToken?: string;
  }) => invoke<AppSettingsPublic>("update_settings", params),
  clearGithubToken: () => invoke<AppSettingsPublic>("clear_github_token"),
  clearWebdavPassword: () => invoke<AppSettingsPublic>("clear_webdav_password"),
  testSyncConnection: (params: {
    mode: SyncMode;
    webdavUrl: string;
    webdavUsername: string;
    webdavPassword?: string;
    remoteFolder: string;
    remoteFilename: string;
    localFolderPath: string;
  }) => invoke<string>("test_sync_connection", params),
  connectAndPullVault: (params: {
    webdavUrl: string;
    webdavUsername: string;
    webdavPassword: string;
    remoteFolder: string;
    remoteFilename: string;
    masterPassword: string;
  }) => invoke<Vault>("connect_and_pull_vault", params),
  syncNow: (forcePush = false) =>
    invoke<SyncResult>("sync_now", { forcePush }),
  importLegacyFile: (filePath: string, legacyPassword?: string) =>
    invoke<ImportSummary>("import_legacy_file", { filePath, legacyPassword }),
  exportHtmlBackup: (targetPath: string) =>
    invoke<void>("export_html_backup", { targetPath }),
  listBackups: () => invoke<BackupInfo[]>("list_backups"),
  restoreBackup: (filename: string) =>
    invoke<Vault>("restore_backup", { filename }),
  checkForUpdates: () => invoke<UpdateInfo>("check_for_updates"),
  installUpdate: (assetApiUrl: string, assetName: string) =>
    invoke<string>("install_update", { assetApiUrl, assetName }),
  getAppVersion: () => invoke<string>("get_app_version"),
  openExternalUrlNative: (url: string) =>
    invoke<void>("open_external_url", { url }),
  checkUrlsStatus: (inputs: UrlCheckInput[]) =>
    invoke<UrlCheckResult[]>("check_urls_status", { inputs }),
};

export async function copySecret(text: string): Promise<void> {
  try {
    await writeText(text);
  } catch {
    await navigator.clipboard.writeText(text);
  }
}

export async function clearClipboard(): Promise<void> {
  try {
    await clear();
  } catch {
    try {
      await navigator.clipboard.writeText("");
    } catch {
      // ignore if window is not focused
    }
  }
}

export async function pickImportFile(): Promise<string | null> {
  const res = await open({
    multiple: false,
    filters: [
      { name: "Экспорт Хранителя паролей", extensions: ["html", "htm", "xml"] },
    ],
  });
  return typeof res === "string" ? res : null;
}

export async function pickLocalFolder(): Promise<string | null> {
  const res = await open({ directory: true, multiple: false });
  return typeof res === "string" ? res : null;
}

export async function pickHtmlSavePath(): Promise<string | null> {
  const res = await save({
    defaultPath: "PassKeeper_backup.html",
    filters: [{ name: "Зашифрованный HTML", extensions: ["html"] }],
  });
  return typeof res === "string" ? res : null;
}

export function isAndroidBridgeAvailable(): boolean {
  return typeof window !== "undefined" && Boolean(window.PassKeeperAndroid);
}

export function isAndroidDevice(): boolean {
  if (typeof navigator === "undefined") return false;
  return /android/i.test(navigator.userAgent);
}

export function installAndroidApk(
  filePath: string
): "launched" | "permission" | "unavailable" | "error" {
  try {
    const res = window.PassKeeperAndroid?.installApk(filePath);
    if (res === "launched" || res === "permission") return res;
    if (!res) return "unavailable";
    return "error";
  } catch {
    return "error";
  }
}

export async function openExternalUrl(rawUrl: string): Promise<void> {
  const trimmed = rawUrl.trim();
  if (!trimmed) return;
  const full = /^https?:\/\//i.test(trimmed)
    ? trimmed
    : trimmed.includes("://")
    ? trimmed
    : `https://${trimmed}`;

  // 1. Prefer native Android Intent.ACTION_VIEW bridge so links never open inside WebView
  if (window.PassKeeperAndroid?.openExternalUrl) {
    try {
      const opened = window.PassKeeperAndroid.openExternalUrl(full);
      if (opened) return;
    } catch {
      // fall through
    }
  }

  // 2. Native Rust command (uses tauri-plugin-opener + Windows rundll32 fallback)
  try {
    await api.openExternalUrlNative(full);
    return;
  } catch {
    // fall through
  }

  // 3. Tauri plugin JS API fallback
  try {
    await openUrl(full);
    return;
  } catch (err) {
    throw new Error(
      `Не удалось открыть ссылку во внешнем браузере: ${String(err)}`
    );
  }
}

export async function isBiometricAvailable(): Promise<boolean> {
  try {
    const status = await checkStatus();
    return Boolean(status.isAvailable);
  } catch {
    return false;
  }
}

export async function promptBiometric(reason: string): Promise<boolean> {
  try {
    await authenticate(reason, { allowDeviceCredential: true });
    return true;
  } catch {
    return false;
  }
}
