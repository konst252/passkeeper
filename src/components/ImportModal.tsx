import { useState } from "react";
import { Upload, X, FileText, Loader2, CheckCircle2 } from "lucide-react";
import { api, pickImportFile } from "../utils/api";
import { useVaultStore } from "../store/useVaultStore";

interface Props {
  open: boolean;
  onClose: () => void;
}

export function ImportModal({ open, onClose }: Props) {
  const { setUnlockedVault, toast } = useVaultStore();
  const [filePath, setFilePath] = useState("");
  const [legacyPassword, setLegacyPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [doneMsg, setDoneMsg] = useState("");

  if (!open) return null;

  const isHtml =
    filePath.toLowerCase().endsWith(".html") ||
    filePath.toLowerCase().endsWith(".htm");

  const handlePick = async () => {
    setError("");
    setDoneMsg("");
    const picked = await pickImportFile();
    if (picked) setFilePath(picked);
  };

  const handleImport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!filePath) return;
    setError("");
    setDoneMsg("");
    setLoading(true);
    try {
      const res = await api.importLegacyFile(
        filePath,
        isHtml ? legacyPassword : undefined
      );
      await setUnlockedVault(res.vault);
      setLegacyPassword("");
      if (res.entriesAdded === 0) {
        setDoneMsg(
          `Новых записей не найдено (разделов добавлено: ${res.sectionsAdded}). Возможно, записи уже были импортированы ранее или файл пустой.`
        );
      } else {
        setDoneMsg(
          `Перенесено: разделов — ${res.sectionsAdded}, записей — ${res.entriesAdded}.`
        );
      }
      toast(`Импортировано записей: ${res.entriesAdded}`, res.entriesAdded > 0 ? "success" : "info");
    } catch (err) {
      setError(String(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-3 backdrop-blur-sm sm:p-4">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-4 shadow-2xl sm:rounded-3xl sm:p-6 dark:border-slate-800 dark:bg-slate-900">
        <div className="mb-4 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Upload className="h-5 w-5 text-indigo-500" />
            <h2 className="text-lg font-bold">Импорт из PK v2.7.6</h2>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <p className="mb-3 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
          Рекомендуемый способ — выбрать <strong>Outfile.xml</strong> из
          старого «Хранителя паролей» (пароль не требуется). Также
          поддерживается зашифрованный <strong>Outfile.html</strong>.
        </p>
        <p className="mb-4 rounded-xl border border-amber-200/80 bg-amber-50/70 px-3 py-2 text-[11px] leading-relaxed text-amber-800 dark:border-amber-500/25 dark:bg-amber-500/10 dark:text-amber-300">
          Файлы <strong>.dat</strong> из папки <strong>PKBackUp</strong>{" "}
          напрямую не открываются — сначала откройте базу в старом{" "}
          <code>PK.exe</code> и экспортируйте в <strong>Outfile.xml</strong>.
        </p>

        <form onSubmit={handleImport} className="space-y-4">
          <button
            type="button"
            onClick={() => void handlePick()}
            className="flex w-full items-center justify-center gap-2 rounded-xl border-2 border-dashed border-slate-300 bg-slate-50 px-4 py-4 text-sm font-medium text-slate-700 transition hover:border-indigo-400 hover:text-indigo-600 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300"
          >
            <FileText className="h-5 w-5" />
            <span className="truncate">
              {filePath
                ? filePath.split(/[\\/]/).pop()
                : "Выбрать Outfile.xml или Outfile.html"}
            </span>
          </button>

          {filePath && isHtml && (
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                Мастер-пароль от старой базы (Outfile.html)
              </label>
              <input
                type="password"
                required
                value={legacyPassword}
                onChange={(e) => setLegacyPassword(e.target.value)}
                placeholder="Введите пароль от старого PK.exe"
                className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 dark:border-slate-700 dark:bg-slate-950"
              />
            </div>
          )}

          {error && (
            <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-300">
              {error}
            </div>
          )}
          {doneMsg && (
            <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-xs font-medium text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              {doneMsg}
            </div>
          )}

          <div className="flex gap-2">
            <button
              type="button"
              onClick={onClose}
              className="min-w-0 flex-1 rounded-xl border border-slate-300 px-3 py-2.5 text-center text-xs font-medium sm:text-sm dark:border-slate-700"
            >
              Закрыть
            </button>
            <button
              type="submit"
              disabled={!filePath || loading}
              className="flex min-w-0 flex-1 items-center justify-center gap-1.5 rounded-xl bg-indigo-600 px-3 py-2.5 text-xs font-semibold text-white transition hover:bg-indigo-500 disabled:opacity-50 sm:text-sm"
            >
              {loading && <Loader2 className="h-4 w-4 shrink-0 animate-spin" />}
              <span className="truncate">Импортировать</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
