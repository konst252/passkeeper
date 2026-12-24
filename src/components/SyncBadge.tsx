import { Cloud, CloudOff, Loader2, CheckCircle2, AlertCircle } from "lucide-react";
import { useVaultStore } from "../store/useVaultStore";

interface Props {
  onOpenSettings: () => void;
}

export function SyncBadge({ onOpenSettings }: Props) {
  const { syncState, syncMessage, settings, syncNow } = useVaultStore();

  const lastTime = settings?.lastSyncAt
    ? new Date(settings.lastSyncAt).toLocaleTimeString("ru-RU", {
        hour: "2-digit",
        minute: "2-digit",
      })
    : null;

  const handleClick = () => {
    if (syncState === "disabled") {
      onOpenSettings();
    } else {
      void syncNow(false);
    }
  };

  if (syncState === "disabled") {
    return (
      <button
        onClick={handleClick}
        title="Настроить облачную синхронизацию"
        className="flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-600 transition hover:border-indigo-400 hover:text-indigo-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400 dark:hover:border-indigo-500 dark:hover:text-indigo-400"
      >
        <CloudOff className="h-3.5 w-3.5" />
        <span className="hidden sm:inline">Без облака</span>
      </button>
    );
  }

  const badgeStyle =
    syncState === "syncing"
      ? "border-indigo-200 bg-indigo-50 text-indigo-700 dark:border-indigo-500/30 dark:bg-indigo-500/10 dark:text-indigo-300"
      : syncState === "ok"
      ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300"
      : syncState === "error" || syncState === "offline"
      ? "border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300"
      : "border-slate-200 bg-white text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300";

  return (
    <button
      onClick={handleClick}
      title={syncMessage || "Нажмите, чтобы синхронизировать сейчас"}
      className={`flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition hover:opacity-85 ${badgeStyle}`}
    >
      {syncState === "syncing" ? (
        <Loader2 className="h-3.5 w-3.5 animate-spin" />
      ) : syncState === "ok" ? (
        <CheckCircle2 className="h-3.5 w-3.5" />
      ) : syncState === "error" || syncState === "offline" ? (
        <AlertCircle className="h-3.5 w-3.5" />
      ) : (
        <Cloud className="h-3.5 w-3.5" />
      )}
      <span className="hidden sm:inline">
        {syncState === "syncing"
          ? "Синк…"
          : syncState === "offline"
          ? "Офлайн"
          : syncState === "error"
          ? "Ошибка"
          : lastTime
          ? `Синк ${lastTime}`
          : "Облако"}
      </span>
    </button>
  );
}
