export interface Section {
  id: string;
  name: string;
  sortOrder: number;
  updatedAt: number;
  deletedAt: number | null;
}

export interface PasswordHistoryItem {
  password: string;
  changedAt: number;
}

export interface Entry {
  id: string;
  sectionId: string;
  title: string;
  login: string;
  password: string;
  url: string;
  email: string;
  notes: string;
  favorite: boolean;
  tags: string[];
  sortOrder: number;
  history: PasswordHistoryItem[];
  createdAt: number;
  updatedAt: number;
  deletedAt: number | null;
}

export interface Vault {
  schemaVersion: number;
  updatedAt: number;
  sections: Section[];
  entries: Entry[];
}

export type SyncMode = "none" | "yandexWebDav" | "localFolder";

export interface SyncSettingsPublic {
  mode: SyncMode;
  webdavUrl: string;
  webdavUsername: string;
  hasWebdavPassword: boolean;
  remoteFolder: string;
  remoteFilename: string;
  localFolderPath: string;
  autoSyncIntervalSec: number;
}

export interface AppSettingsPublic {
  sync: SyncSettingsPublic;
  autoLockMinutes: number;
  clipboardClearSeconds: number;
  theme: "system" | "light" | "dark";
  biometricEnabled: boolean;
  biometricAutoPrompt: boolean;
  lastSyncAt: number | null;
  githubRepo: string;
  hasGithubToken: boolean;
}

export interface VaultStatus {
  exists: boolean;
  unlocked: boolean;
  hasBiometricSecret: boolean;
  vaultPath: string;
  settings: AppSettingsPublic;
}

export interface SyncResult {
  status: string;
  message: string;
  syncedAt: number;
  merged: boolean;
  uploaded: boolean;
  downloaded: boolean;
  vault: Vault | null;
}

export interface BackupInfo {
  filename: string;
  createdAt: string;
  sizeBytes: number;
}

export interface UpdateInfo {
  currentVersion: string;
  latestVersion: string;
  updateAvailable: boolean;
  releaseName: string;
  releaseNotes: string;
  publishedAt: string;
  htmlUrl: string;
  assetName: string | null;
  assetApiUrl: string | null;
  assetSize: number | null;
}

export interface ImportSummary {
  sectionsAdded: number;
  entriesAdded: number;
  vault: Vault;
}

export type SpecialFilter = "all" | "favorites" | "weak" | "reused";

export interface UrlCheckInput {
  id: string;
  url: string;
}

export type UrlCheckStatus =
  | "ok"
  | "restricted"
  | "not_found"
  | "server_error"
  | "dead"
  | "invalid";

export interface UrlCheckResult {
  id: string;
  url: string;
  status: UrlCheckStatus;
  httpCode: number | null;
  finalUrl: string | null;
  message: string;
}

declare global {
  interface Window {
    PassKeeperAndroid?: {
      openExternalUrl: (url: string) => boolean;
      installApk: (filePath: string) => string;
    };
  }
}
