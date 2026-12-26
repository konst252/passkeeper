import { useState, useEffect, useRef, useCallback } from "react";
import {
  Shield,
  Eye,
  EyeOff,
  Fingerprint,
  Cloud,
  Lock,
  PlusCircle,
  Loader2,
  ArrowLeft,
} from "lucide-react";
import { api, isBiometricAvailable, promptBiometric } from "../utils/api";
import { useVaultStore } from "../store/useVaultStore";

type Mode = "unlock" | "create" | "connect";

export function LockScreen() {
  const {
    vaultExists,
    hasBiometricSecret,
    settings,
    manualLock,
    setUnlockedVault,
    toast,
  } = useVaultStore();

  const [mode, setMode] = useState<Mode>(vaultExists ? "unlock" : "create");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPw, setShowPw] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [bioReady, setBioReady] = useState(false);
  const autoPromptedRef = useRef(false);

  // Connect to Yandex.Disk WebDAV fields (for PC #2 & Android first run)
  const [webdavUrl, setWebdavUrl] = useState("https://webdav.yandex.ru");
  const [webdavUsername, setWebdavUsername] = useState("");
  const [webdavPassword, setWebdavPassword] = useState("");
  const [remoteFolder, setRemoteFolder] = useState("PassKeeper");

  useEffect(() => {
    setMode(vaultExists ? "unlock" : "create");
  }, [vaultExists]);

  useEffect(() => {
    let active = true;
    void (async () => {
      if (vaultExists && hasBiometricSecret) {
        const ok = await isBiometricAvailable();
        if (active) setBioReady(ok);
      } else if (active) {
        setBioReady(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [vaultExists, hasBiometricSecret]);

  const handleBiometric = useCallback(async () => {
    setError("");
    const ok = await promptBiometric("Разблокировать PassKeeper");
    if (!ok) return;
    setLoading(true);
    try {
      const vault = await api.unlockWithBiometric();
      await setUnlockedVault(vault);
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(false);
    }
  }, [setUnlockedVault]);

  // Auto-trigger biometric prompt on launch/auto-lock when enabled in settings
  useEffect(() => {
    if (
      autoPromptedRef.current ||
      mode !== "unlock" ||
      !bioReady ||
      !settings?.biometricAutoPrompt ||
      manualLock
    ) {
      return;
    }
    autoPromptedRef.current = true;
    void handleBiometric();
  }, [mode, bioReady, settings?.biometricAutoPrompt, manualLock, handleBiometric]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      if (mode === "unlock") {
        const vault = await api.unlockVault(password);
        setPassword("");
        await setUnlockedVault(vault);
      } else if (mode === "create") {
        if (password.length < 4) {
          setError("Минимум 4 символа");
          return;
        }
        if (password !== confirmPassword) {
          setError("Пароли не совпадают");
          return;
        }
        const vault = await api.createVault(password);
        setPassword("");
        setConfirmPassword("");
        await setUnlockedVault(vault);
        toast("База создана и зашифрована Argon2id + AES-256-GCM", "success");
      } else if (mode === "connect") {
        const vault = await api.connectAndPullVault({
          webdavUrl,
          webdavUsername,
          webdavPassword,
          remoteFolder,
          remoteFilename: "vault.pkv",
          masterPassword: password,
        });
        setPassword("");
        setWebdavPassword("");
        await setUnlockedVault(vault);
        toast("База загружена с Яндекс.Диска!", "success");
      }
    } catch (err) {
      setError(String(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="safe-top safe-bottom flex h-full w-full items-center justify-center overflow-y-auto bg-gradient-to-br from-slate-100 via-indigo-50/40 to-cyan-50/40 p-4 dark:from-slate-950 dark:via-indigo-950/30 dark:to-slate-950">
      <div className="w-full max-w-md rounded-3xl border border-slate-200/80 bg-white/90 p-6 shadow-xl shadow-slate-900/5 backdrop-blur-xl sm:p-8 dark:border-slate-800/80 dark:bg-slate-900/90 dark:shadow-black/40">
        <div className="mb-6 flex flex-col items-center text-center">
          <div className="mb-3 flex h-16 w-16 items-center justify-center rounded-2xl bg-gradient-to-br from-indigo-600 via-blue-500 to-cyan-400 text-white shadow-lg shadow-indigo-500/30">
            <Shield className="h-9 w-9" />
          </div>
          <h1 className="text-2xl font-bold tracking-tight">PassKeeper</h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            {mode === "unlock"
              ? "Введите мастер-пароль для доступа к базе"
              : mode === "create"
              ? "Создайте новую зашифрованную базу"
              : "Подключите существующую базу с Яндекс.Диска"}
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          {mode === "connect" && (
            <div className="space-y-3 rounded-2xl border border-slate-200 bg-slate-50/70 p-3.5 dark:border-slate-800 dark:bg-slate-950/60">
              <button
                type="button"
                onClick={() => {
                  setMode(vaultExists ? "unlock" : "create");
                  setError("");
                }}
                className="flex items-center gap-1 text-xs font-medium text-indigo-600 hover:underline dark:text-indigo-400"
              >
                <ArrowLeft className="h-3.5 w-3.5" /> Назад
              </button>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                  Логин Яндекс (e-mail)
                </label>
                <input
                  type="text"
                  required
                  value={webdavUsername}
                  onChange={(e) => setWebdavUsername(e.target.value)}
                  placeholder="name@yandex.ru"
                  className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm outline-none transition focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 dark:border-slate-700 dark:bg-slate-900"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                  Пароль приложения WebDAV
                </label>
                <input
                  type="password"
                  required
                  value={webdavPassword}
                  onChange={(e) => setWebdavPassword(e.target.value)}
                  placeholder="Из Яндекс ID → Пароли приложений"
                  className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm outline-none transition focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 dark:border-slate-700 dark:bg-slate-900"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                    Папка на диске
                  </label>
                  <input
                    type="text"
                    value={remoteFolder}
                    onChange={(e) => setRemoteFolder(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs outline-none focus:border-indigo-500 dark:border-slate-700 dark:bg-slate-900"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                    Сервер WebDAV
                  </label>
                  <input
                    type="text"
                    value={webdavUrl}
                    onChange={(e) => setWebdavUrl(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs outline-none focus:border-indigo-500 dark:border-slate-700 dark:bg-slate-900"
                  />
                </div>
              </div>
            </div>
          )}

          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-600 dark:text-slate-400">
              Мастер-пароль
            </label>
            <div className="relative">
              <input
                type={showPw ? "text" : "password"}
                required
                autoFocus
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={
                  mode === "create" ? "Придумайте надёжный пароль" : "••••••••••"
                }
                className="w-full rounded-xl border border-slate-300 bg-white py-3 pl-4 pr-11 text-sm outline-none transition focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 dark:border-slate-700 dark:bg-slate-950"
              />
              <button
                type="button"
                onClick={() => setShowPw((v) => !v)}
                className="absolute right-3 top-1/2 -translate-y-1/2 rounded-lg p-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                aria-label="Показать пароль"
              >
                {showPw ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>

          {mode === "create" && (
            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-600 dark:text-slate-400">
                Повторите мастер-пароль
              </label>
              <input
                type={showPw ? "text" : "password"}
                required
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Повторите для проверки"
                className="w-full rounded-xl border border-slate-300 bg-white px-4 py-3 text-sm outline-none transition focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 dark:border-slate-700 dark:bg-slate-950"
              />
            </div>
          )}

          {error && (
            <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-300">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-indigo-600 to-blue-600 py-3 text-sm font-semibold text-white shadow-md shadow-indigo-500/25 transition hover:from-indigo-500 hover:to-blue-500 disabled:opacity-60"
          >
            {loading ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : mode === "unlock" ? (
              <Lock className="h-4 w-4" />
            ) : mode === "create" ? (
              <PlusCircle className="h-4 w-4" />
            ) : (
              <Cloud className="h-4 w-4" />
            )}
            {mode === "unlock"
              ? "Открыть базу"
              : mode === "create"
              ? "Создать базу"
              : "Скачать и открыть базу"}
          </button>
        </form>

        {mode === "unlock" && bioReady && (
          <button
            type="button"
            disabled={loading}
            onClick={() => void handleBiometric()}
            className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white py-2.5 text-sm font-medium text-slate-700 transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            <Fingerprint className="h-5 w-5 text-indigo-500" />
            Войти по отпечатку пальца
          </button>
        )}

        {mode !== "connect" && (
          <div className="mt-5 flex flex-col gap-2 border-t border-slate-200/70 pt-4 text-center dark:border-slate-800">
            <button
              type="button"
              onClick={() => {
                setMode("connect");
                setError("");
              }}
              className="flex items-center justify-center gap-1.5 text-xs font-medium text-indigo-600 transition hover:text-indigo-500 dark:text-indigo-400"
            >
              <Cloud className="h-3.5 w-3.5" />
              Подключить готовую базу с Яндекс.Диска
            </button>
            <p className="text-[11px] text-slate-400">
              Шифрование Argon2id + AES-256-GCM • Облако не видит ваши пароли
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
