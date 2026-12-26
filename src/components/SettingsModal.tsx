import { useState, useEffect } from "react";
import {
  X,
  Cloud,
  Shield,
  Archive,
  RefreshCw,
  FolderOpen,
  Loader2,
  CheckCircle2,
  Download,
  ExternalLink,
  Fingerprint,
} from "lucide-react";
import {
  api,
  installAndroidApk,
  isAndroidBridgeAvailable,
  isBiometricAvailable,
  openExternalUrl,
  pickHtmlSavePath,
  pickLocalFolder,
} from "../utils/api";
import { useVaultStore } from "../store/useVaultStore";
import type { BackupInfo, SyncMode, UpdateInfo } from "../types/vault";

interface Props {
  open: boolean;
  onClose: () => void;
}

type Tab = "cloud" | "security" | "backups" | "updates";

export function SettingsModal({ open, onClose }: Props) {
  const { settings, setSettings, setUnlockedVault, toast, appVersion } =
    useVaultStore();

  const [tab, setTab] = useState<Tab>("cloud");
  const [mode, setMode] = useState<SyncMode>("none");
  const [webdavUrl, setWebdavUrl] = useState("https://webdav.yandex.ru");
  const [webdavUsername, setWebdavUsername] = useState("");
  const [webdavPassword, setWebdavPassword] = useState("");
  const [remoteFolder, setRemoteFolder] = useState("PassKeeper");
  const [remoteFilename, setRemoteFilename] = useState("vault.pkv");
  const [localFolderPath, setLocalFolderPath] = useState("");
  const [autoSyncSec, setAutoSyncSec] = useState(60);
  const [autoLockMin, setAutoLockMin] = useState(5);
  const [clipSec, setClipSec] = useState(20);
  const [theme, setTheme] = useState<"system" | "light" | "dark">("system");
  const [githubRepo, setGithubRepo] = useState("konst252/passkeeper");
  const [githubToken, setGithubToken] = useState("");

  const [curPw, setCurPw] = useState("");
  const [newPw, setNewPw] = useState("");
  const [bioAvailable, setBioAvailable] = useState(false);

  const [backups, setBackups] = useState<BackupInfo[]>([]);
  const [updateInfo, setUpdateInfo] = useState<UpdateInfo | null>(null);
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState("");

  useEffect(() => {
    if (!open || !settings) return;
    setMode(settings.sync.mode);
    setWebdavUrl(settings.sync.webdavUrl);
    setWebdavUsername(settings.sync.webdavUsername);
    setWebdavPassword("");
    setRemoteFolder(settings.sync.remoteFolder);
    setRemoteFilename(settings.sync.remoteFilename);
    setLocalFolderPath(settings.sync.localFolderPath);
    setAutoSyncSec(settings.sync.autoSyncIntervalSec);
    setAutoLockMin(settings.autoLockMinutes);
    setClipSec(settings.clipboardClearSeconds);
    setTheme(settings.theme);
    setGithubRepo(settings.githubRepo);
    setGithubToken("");
    setStatusMsg("");
    setUpdateInfo(null);

    void isBiometricAvailable().then(setBioAvailable);
    void api.listBackups().then(setBackups).catch(() => {});
  }, [open, settings]);

  if (!open || !settings) return null;

  const handleSave = async () => {
    setBusy(true);
    setStatusMsg("");
    try {
      const updated = await api.updateSettings({
        mode,
        webdavUrl,
        webdavUsername,
        webdavPassword: webdavPassword || undefined,
        remoteFolder,
        remoteFilename,
        localFolderPath,
        autoSyncIntervalSec: autoSyncSec,
        autoLockMinutes: autoLockMin,
        clipboardClearSeconds: clipSec,
        theme,
        githubRepo,
        githubToken: githubToken || undefined,
      });
      setSettings(updated);
      setWebdavPassword("");
      setGithubToken("");
      toast("Настройки сохранены", "success");
      if (mode !== "none") {
        void useVaultStore.getState().syncNow(false);
      }
    } catch (e) {
      toast(String(e), "error");
    } finally {
      setBusy(false);
    }
  };

  const handleTest = async () => {
    setBusy(true);
    setStatusMsg("");
    try {
      const msg = await api.testSyncConnection({
        mode,
        webdavUrl,
        webdavUsername,
        webdavPassword: webdavPassword || undefined,
        remoteFolder,
        remoteFilename,
        localFolderPath,
      });
      setStatusMsg(msg);
      toast(msg, "success");
    } catch (e) {
      setStatusMsg(String(e));
      toast(String(e), "error");
    } finally {
      setBusy(false);
    }
  };

  const handleToggleBio = async () => {
    try {
      const next = await api.setBiometricEnabled(!settings.biometricEnabled);
      setSettings(next);
      toast(
        next.biometricEnabled
          ? "Вход по отпечатку пальца включён"
          : "Вход по отпечатку пальца отключён",
        "success"
      );
    } catch (e) {
      toast(String(e), "error");
    }
  };

  const handleToggleBioAutoPrompt = async () => {
    try {
      const next = await api.setBiometricAutoPrompt(
        !settings.biometricAutoPrompt
      );
      setSettings(next);
      toast(
        next.biometricAutoPrompt
          ? "При запуске будет сразу предлагаться отпечаток"
          : "Автозапрос отпечатка при запуске отключён",
        "success"
      );
    } catch (e) {
      toast(String(e), "error");
    }
  };

  const handleChangeMaster = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api.changeMasterPassword(curPw, newPw);
      setCurPw("");
      setNewPw("");
      toast("Мастер-пароль изменён", "success");
      if (settings.sync.mode !== "none") {
        void useVaultStore.getState().syncNow(false, true);
      }
    } catch (err) {
      toast(String(err), "error");
    } finally {
      setBusy(false);
    }
  };

  const handleExportHtml = async () => {
    const target = await pickHtmlSavePath();
    if (!target) return;
    try {
      await api.exportHtmlBackup(target);
      toast("Зашифрованный HTML сохранён", "success");
    } catch (e) {
      toast(String(e), "error");
    }
  };

  const handleRestore = async (filename: string) => {
    if (!confirm(`Восстановить базу из резервной копии ${filename}?`)) return;
    try {
      const vault = await api.restoreBackup(filename);
      await setUnlockedVault(vault);
      toast("Резервная копия восстановлена", "success");
      onClose();
    } catch (e) {
      toast(String(e), "error");
    }
  };

  const handleCheckUpdate = async () => {
    setBusy(true);
    setStatusMsg("");
    try {
      const info = await api.checkForUpdates();
      setUpdateInfo(info);
    } catch (e) {
      setStatusMsg(String(e));
    } finally {
      setBusy(false);
    }
  };

  const handleInstallUpdate = async () => {
    if (!updateInfo?.assetApiUrl || !updateInfo.assetName) {
      if (updateInfo?.htmlUrl) {
        void openExternalUrl(updateInfo.htmlUrl).catch((e) =>
          toast(String(e), "error")
        );
      }
      return;
    }
    setBusy(true);
    try {
      const path = await api.installUpdate(
        updateInfo.assetApiUrl,
        updateInfo.assetName
      );
      if (isAndroidBridgeAvailable()) {
        const res = installAndroidApk(path);
        if (res === "launched") {
          toast("Открываем установщик Android…", "success");
        } else if (res === "permission") {
          toast(
            "Разрешите установку из PassKeeper в настройках Android и нажмите снова",
            "info"
          );
        } else {
          toast(`APK сохранён: ${path}`, "info");
        }
      } else {
        toast(`Обновление скачано: ${path}`, "success");
      }
    } catch (e) {
      toast(String(e), "error");
    } finally {
      setBusy(false);
    }
  };

  const tabs: { id: Tab; label: string; icon: React.ReactNode }[] = [
    { id: "cloud", label: "Облако", icon: <Cloud className="h-4 w-4" /> },
    { id: "security", label: "Защита", icon: <Shield className="h-4 w-4" /> },
    { id: "backups", label: "Копии", icon: <Archive className="h-4 w-4" /> },
    { id: "updates", label: "Обновления", icon: <RefreshCw className="h-4 w-4" /> },
  ];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-3 backdrop-blur-sm sm:p-4">
      <div className="flex max-h-[92vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl sm:rounded-3xl dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center justify-between gap-2 border-b border-slate-200 px-4 py-3 sm:px-5 sm:py-4 dark:border-slate-800">
          <h2 className="truncate text-base font-bold sm:text-lg">Настройки</h2>
          <button
            onClick={onClose}
            className="shrink-0 rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="grid grid-cols-4 gap-1 border-b border-slate-200 bg-slate-50 p-1.5 sm:px-3 sm:py-2 dark:border-slate-800 dark:bg-slate-950/60">
          {tabs.map((t) => (
            <button
              key={t.id}
              onClick={() => {
                setTab(t.id);
                setStatusMsg("");
              }}
              className={`flex min-w-0 flex-col items-center justify-center gap-0.5 rounded-xl px-1 py-1.5 text-[10px] font-semibold transition sm:flex-row sm:gap-1.5 sm:px-2 sm:py-2 sm:text-xs ${
                tab === t.id
                  ? "bg-white text-indigo-600 shadow-sm dark:bg-slate-800 dark:text-indigo-400"
                  : "text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200"
              }`}
            >
              <span className="shrink-0">{t.icon}</span>
              <span className="max-w-full truncate">{t.label}</span>
            </button>
          ))}
        </div>

        <div className="flex-1 overflow-y-auto p-3.5 sm:p-5">
          {tab === "cloud" && (
            <div className="space-y-4">
              <div>
                <label className="mb-1.5 block text-xs font-medium text-slate-600 dark:text-slate-400">
                  Способ синхронизации
                </label>
                <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-3 sm:gap-2">
                  {[
                    { id: "yandexWebDav", label: "Яндекс.Диск" },
                    { id: "localFolder", label: "Папка облака" },
                    { id: "none", label: "Выкл" },
                  ].map((item) => (
                    <button
                      key={item.id}
                      onClick={() => setMode(item.id as SyncMode)}
                      className={`min-w-0 rounded-xl border px-3 py-2 text-center text-xs font-semibold leading-tight transition ${
                        mode === item.id
                          ? "border-indigo-500 bg-indigo-50 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300"
                          : "border-slate-200 text-slate-600 dark:border-slate-700 dark:text-slate-400"
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>

              {mode === "yandexWebDav" && (
                <div className="space-y-3 rounded-2xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-950/60">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                      Логин Яндекс (e-mail)
                    </label>
                    <input
                      value={webdavUsername}
                      onChange={(e) => setWebdavUsername(e.target.value)}
                      placeholder="name@yandex.ru"
                      className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-indigo-500 dark:border-slate-700 dark:bg-slate-900"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                      Пароль приложения WebDAV{" "}
                      {settings.sync.hasWebdavPassword && (
                        <span className="text-emerald-600 dark:text-emerald-400">
                          (уже сохранён)
                        </span>
                      )}
                    </label>
                    <input
                      type="password"
                      value={webdavPassword}
                      onChange={(e) => setWebdavPassword(e.target.value)}
                      placeholder={
                        settings.sync.hasWebdavPassword
                          ? "Оставьте пустым, чтобы не менять"
                          : "Создаётся в Яндекс ID → Пароли приложений"
                      }
                      className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-indigo-500 dark:border-slate-700 dark:bg-slate-900"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                        Папка на диске
                      </label>
                      <input
                        value={remoteFolder}
                        onChange={(e) => setRemoteFolder(e.target.value)}
                        className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs outline-none focus:border-indigo-500 dark:border-slate-700 dark:bg-slate-900"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                        Имя файла
                      </label>
                      <input
                        value={remoteFilename}
                        onChange={(e) => setRemoteFilename(e.target.value)}
                        className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs outline-none focus:border-indigo-500 dark:border-slate-700 dark:bg-slate-900"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                      Адрес WebDAV
                    </label>
                    <input
                      value={webdavUrl}
                      onChange={(e) => setWebdavUrl(e.target.value)}
                      className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs outline-none focus:border-indigo-500 dark:border-slate-700 dark:bg-slate-900"
                    />
                  </div>
                </div>
              )}

              {mode === "localFolder" && (
                <div className="space-y-2 rounded-2xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-950/60">
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
                    Путь к папке Яндекс.Диска / Google Диска на ПК
                  </label>
                  <div className="flex gap-2">
                    <input
                      value={localFolderPath}
                      onChange={(e) => setLocalFolderPath(e.target.value)}
                      placeholder="C:\Users\...\YandexDisk\PassKeeper"
                      className="min-w-0 flex-1 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs outline-none focus:border-indigo-500 dark:border-slate-700 dark:bg-slate-900"
                    />
                    <button
                      type="button"
                      onClick={async () => {
                        const p = await pickLocalFolder();
                        if (p) setLocalFolderPath(p);
                      }}
                      className="shrink-0 rounded-xl border border-slate-300 bg-white px-3 py-2 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                    >
                      <FolderOpen className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              )}

              {mode !== "none" && (
                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-600 dark:text-slate-400">
                    Интервал фоновой проверки (сек.)
                  </span>
                  <input
                    type="number"
                    min={15}
                    max={3600}
                    value={autoSyncSec}
                    onChange={(e) => setAutoSyncSec(Number(e.target.value) || 60)}
                    className="w-20 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-right dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
              )}

              {statusMsg && (
                <div className="rounded-xl border border-indigo-200 bg-indigo-50 px-3 py-2 text-xs text-indigo-800 dark:border-indigo-500/30 dark:bg-indigo-500/10 dark:text-indigo-200">
                  {statusMsg}
                </div>
              )}

              <div className="flex flex-col gap-2 sm:flex-row">
                {mode !== "none" && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleTest()}
                    className="flex-1 rounded-xl border border-slate-300 px-3 py-2.5 text-center text-sm font-medium transition hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800"
                  >
                    Проверить
                  </button>
                )}
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleSave()}
                  className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-indigo-600 px-3 py-2.5 text-sm font-semibold text-white hover:bg-indigo-500 disabled:opacity-60"
                >
                  {busy && <Loader2 className="h-4 w-4 shrink-0 animate-spin" />}
                  <span>Сохранить</span>
                </button>
              </div>
            </div>
          )}

          {tab === "security" && (
            <div className="space-y-5">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="text-xs">
                  <span className="mb-1 block font-medium text-slate-600 dark:text-slate-400">
                    Тема оформления
                  </span>
                  <select
                    value={theme}
                    onChange={(e) =>
                      setTheme(e.target.value as "system" | "light" | "dark")
                    }
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                  >
                    <option value="system">Системная</option>
                    <option value="light">Светлая</option>
                    <option value="dark">Тёмная</option>
                  </select>
                </label>
                <label className="text-xs">
                  <span className="mb-1 block font-medium text-slate-600 dark:text-slate-400">
                    Автоблокировка (мин., 0 = выкл)
                  </span>
                  <input
                    type="number"
                    min={0}
                    max={120}
                    value={autoLockMin}
                    onChange={(e) => setAutoLockMin(Number(e.target.value) || 0)}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                  />
                </label>
                <label className="text-xs">
                  <span className="mb-1 block font-medium text-slate-600 dark:text-slate-400">
                    Очистка буфера обмена (сек.)
                  </span>
                  <input
                    type="number"
                    min={0}
                    max={300}
                    value={clipSec}
                    onChange={(e) => setClipSec(Number(e.target.value) || 0)}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                  />
                </label>
              </div>

              <button
                type="button"
                onClick={() => void handleSave()}
                className="w-full rounded-xl bg-indigo-600 py-2 text-sm font-semibold text-white hover:bg-indigo-500"
              >
                Применить параметры
              </button>

              {bioAvailable && (
                <div className="space-y-2 rounded-2xl border border-slate-200 p-4 dark:border-slate-800">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-3">
                      <Fingerprint className="h-6 w-6 shrink-0 text-indigo-500" />
                      <div className="min-w-0">
                        <div className="text-sm font-semibold">Отпечаток пальца</div>
                        <div className="text-xs text-slate-500">
                          Быстрый вход без ввода мастер-пароля
                        </div>
                      </div>
                    </div>
                    <button
                      onClick={() => void handleToggleBio()}
                      className={`shrink-0 rounded-full px-4 py-1.5 text-xs font-semibold transition ${
                        settings.biometricEnabled
                          ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300"
                          : "bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300"
                      }`}
                    >
                      {settings.biometricEnabled ? "Включён" : "Выключен"}
                    </button>
                  </div>

                  {settings.biometricEnabled && (
                    <div className="flex items-center justify-between gap-2 border-t border-slate-100 pt-2.5 dark:border-slate-800">
                      <div className="text-xs text-slate-600 dark:text-slate-300">
                        Запрашивать отпечаток при запуске
                      </div>
                      <button
                        onClick={() => void handleToggleBioAutoPrompt()}
                        className={`shrink-0 rounded-full px-3.5 py-1 text-[11px] font-semibold transition ${
                          settings.biometricAutoPrompt
                            ? "bg-indigo-100 text-indigo-700 dark:bg-indigo-500/20 dark:text-indigo-300"
                            : "bg-slate-200 text-slate-600 dark:bg-slate-800 dark:text-slate-400"
                        }`}
                      >
                        {settings.biometricAutoPrompt ? "Вкл." : "Выкл."}
                      </button>
                    </div>
                  )}
                </div>
              )}

              <form
                onSubmit={handleChangeMaster}
                className="space-y-2.5 rounded-2xl border border-slate-200 p-4 dark:border-slate-800"
              >
                <div className="text-sm font-semibold">Смена мастер-пароля</div>
                <input
                  type="password"
                  required
                  value={curPw}
                  onChange={(e) => setCurPw(e.target.value)}
                  placeholder="Текущий мастер-пароль"
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                />
                <input
                  type="password"
                  required
                  value={newPw}
                  onChange={(e) => setNewPw(e.target.value)}
                  placeholder="Новый мастер-пароль"
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                />
                <button
                  type="submit"
                  disabled={busy}
                  className="w-full rounded-xl border border-indigo-300 bg-indigo-50 py-2 text-xs font-semibold text-indigo-700 hover:bg-indigo-100 dark:border-indigo-500/30 dark:bg-indigo-500/10 dark:text-indigo-300"
                >
                  Изменить мастер-пароль
                </button>
              </form>
            </div>
          )}

          {tab === "backups" && (
            <div className="space-y-4">
              <button
                onClick={() => void handleExportHtml()}
                className="flex w-full items-center justify-center gap-2 rounded-xl border border-indigo-300 bg-indigo-50 py-2.5 text-sm font-semibold text-indigo-700 transition hover:bg-indigo-100 dark:border-indigo-500/30 dark:bg-indigo-500/10 dark:text-indigo-300"
              >
                <Download className="h-4 w-4" />
                Сохранить экстренную копию (зашифрованный HTML)
              </button>

              <div>
                <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Локальные автобэкапы (до 20 копий)
                </h3>
                {backups.length === 0 ? (
                  <p className="text-xs text-slate-400">Копий пока нет.</p>
                ) : (
                  <div className="space-y-1.5">
                    {backups.map((b) => (
                      <div
                        key={b.filename}
                        className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 px-3 py-2 text-xs dark:border-slate-800"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="truncate font-mono font-medium">
                            {b.filename}
                          </div>
                          <div className="text-slate-400">
                            {(b.sizeBytes / 1024).toFixed(1)} КБ
                          </div>
                        </div>
                        <button
                          onClick={() => void handleRestore(b.filename)}
                          className="shrink-0 rounded-lg bg-slate-100 px-2.5 py-1 font-medium hover:bg-indigo-100 hover:text-indigo-700 dark:bg-slate-800 dark:hover:bg-indigo-500/20 dark:hover:text-indigo-300"
                        >
                          Восстановить
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {tab === "updates" && (
            <div className="space-y-4">
              <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 text-sm dark:border-slate-800 dark:bg-slate-950/60">
                <div className="font-semibold">Текущая версия: v{appVersion}</div>
                <div className="mt-1 text-xs text-slate-500">
                  Репозиторий: {settings.githubRepo}
                </div>
              </div>

              <div className="space-y-2">
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
                  GitHub репозиторий (владелец/имя)
                </label>
                <input
                  value={githubRepo}
                  onChange={(e) => setGithubRepo(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                />
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
                  GitHub-токен (необязательно){" "}
                  {settings.hasGithubToken && (
                    <span className="text-emerald-600 dark:text-emerald-400">
                      (уже сохранён)
                    </span>
                  )}
                </label>
                <input
                  type="password"
                  value={githubToken}
                  onChange={(e) => setGithubToken(e.target.value)}
                  placeholder="github_pat_... (право Contents: Read)"
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                />
                <div className="flex flex-col gap-2 sm:flex-row">
                  <button
                    onClick={() => void handleSave()}
                    className="flex-1 rounded-xl border border-slate-300 px-3 py-2 text-center text-xs font-semibold dark:border-slate-700"
                  >
                    Сохранить токен
                  </button>
                  <button
                    disabled={busy}
                    onClick={() => void handleCheckUpdate()}
                    className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-indigo-600 px-3 py-2 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-60"
                  >
                    {busy && <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />}
                    <span>Проверить обновления</span>
                  </button>
                </div>
              </div>

              {statusMsg && (
                <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
                  {statusMsg}
                </div>
              )}

              {updateInfo && (
                <div className="rounded-2xl border border-slate-200 p-4 text-sm dark:border-slate-800">
                  {updateInfo.updateAvailable ? (
                    <div className="space-y-3">
                      <div className="font-semibold text-emerald-600 dark:text-emerald-400">
                        Доступна новая версия: v{updateInfo.latestVersion}
                      </div>
                      {updateInfo.releaseNotes && (
                        <p className="whitespace-pre-wrap text-xs text-slate-500">
                          {updateInfo.releaseNotes}
                        </p>
                      )}
                      <div className="flex gap-2">
                        <button
                          disabled={busy}
                          onClick={() => void handleInstallUpdate()}
                          className="flex min-w-0 flex-1 items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-500"
                        >
                          <Download className="h-4 w-4 shrink-0" />
                          <span className="truncate">Скачать и установить</span>
                        </button>
                        <button
                          onClick={() =>
                            void openExternalUrl(updateInfo.htmlUrl).catch((e) =>
                              toast(String(e), "error")
                            )
                          }
                          className="shrink-0 rounded-xl border border-slate-300 px-3 py-2 dark:border-slate-700"
                          title="Открыть на GitHub"
                        >
                          <ExternalLink className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-center gap-2 text-xs font-medium text-emerald-600 dark:text-emerald-400">
                      <CheckCircle2 className="h-4 w-4" />
                      У вас установлена последняя версия (v{updateInfo.currentVersion})
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
