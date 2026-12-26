import { useState, useEffect } from "react";
import { RefreshCw, Copy, Check, X, Wand2 } from "lucide-react";
import {
  DEFAULT_GEN_OPTIONS,
  PASSWORD_PRESETS,
  evaluatePassword,
  generatePassword,
  type GeneratorOptions,
} from "../utils/passwordGen";
import { useVaultStore } from "../store/useVaultStore";

interface Props {
  open: boolean;
  onClose: () => void;
  onApply?: (password: string) => void;
  applyLabel?: string;
}

export function PasswordGeneratorModal({
  open,
  onClose,
  onApply,
  applyLabel = "Подставить",
}: Props) {
  const { copyWithTimer } = useVaultStore();
  const [opts, setOpts] = useState<GeneratorOptions>(DEFAULT_GEN_OPTIONS);
  const [activePreset, setActivePreset] = useState<string | null>("simple");
  const [result, setResult] = useState("");
  const [copied, setCopied] = useState(false);

  const regen = (nextOpts = opts) => {
    setResult(generatePassword(nextOpts));
    setCopied(false);
  };

  useEffect(() => {
    if (open) regen(opts);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  if (!open) return null;

  const strength = evaluatePassword(result);
  const updateOpt = <K extends keyof GeneratorOptions>(
    k: K,
    v: GeneratorOptions[K]
  ) => {
    const next = { ...opts, [k]: v };
    if (
      next.mode === "random" &&
      !next.lowercase &&
      !next.uppercase &&
      !next.digits &&
      !next.symbols
    ) {
      return;
    }
    setActivePreset(null);
    setOpts(next);
    regen(next);
  };

  const applyPreset = (id: string, partial: Partial<GeneratorOptions>) => {
    const next: GeneratorOptions = { ...opts, ...partial };
    setActivePreset(id);
    setOpts(next);
    regen(next);
  };

  const strengthColor =
    strength.score <= 1
      ? "bg-red-500"
      : strength.score === 2
      ? "bg-amber-500"
      : strength.score === 3
      ? "bg-blue-500"
      : "bg-emerald-500";

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-3 backdrop-blur-sm">
      <div className="max-h-[92vh] w-full max-w-md overflow-y-auto rounded-2xl border border-slate-200 bg-white p-4 shadow-2xl sm:rounded-3xl sm:p-5 dark:border-slate-800 dark:bg-slate-900">
        {/* Header */}
        <div className="mb-3 flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <Wand2 className="h-4 w-4 shrink-0 text-indigo-500" />
            <h2 className="truncate text-base font-bold sm:text-lg">
              Генератор паролей
            </h2>
          </div>
          <button
            onClick={onClose}
            className="shrink-0 rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Presets: 2x2 on narrow phones, 4x1 on larger screens */}
        <div className="mb-2.5 grid grid-cols-2 gap-1.5 sm:grid-cols-4">
          {PASSWORD_PRESETS.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => applyPreset(p.id, p.options)}
              className={`min-w-0 rounded-xl border px-2 py-1.5 text-center transition ${
                activePreset === p.id
                  ? "border-indigo-500 bg-indigo-50 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300"
                  : "border-slate-200 text-slate-700 hover:bg-slate-50 dark:border-slate-800 dark:text-slate-300 dark:hover:bg-slate-800"
              }`}
            >
              <div className="truncate text-xs font-semibold leading-tight">
                {p.label}
              </div>
              <div className="truncate text-[10px] leading-tight text-slate-400">
                {p.hint}
              </div>
            </button>
          ))}
        </div>

        {/* Generated output */}
        <div className="mb-2.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 dark:border-slate-800 dark:bg-slate-950">
          <div className="flex items-center justify-between gap-2">
            <code className="min-w-0 flex-1 break-all font-mono text-sm font-semibold tracking-wide text-slate-900 sm:text-base dark:text-slate-100">
              {result}
            </code>
            <button
              onClick={() => regen()}
              title="Сгенерировать новый"
              className="shrink-0 rounded-lg p-1.5 text-slate-500 transition hover:bg-slate-200 dark:hover:bg-slate-800"
            >
              <RefreshCw className="h-4 w-4" />
            </button>
          </div>
          <div className="mt-2 flex items-center gap-2">
            <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
              <div
                className={`h-full transition-all ${strengthColor}`}
                style={{ width: `${Math.min(100, (strength.score / 4) * 100)}%` }}
              />
            </div>
            <span className="shrink-0 text-[11px] font-medium text-slate-500 dark:text-slate-400">
              {strength.label} • {strength.bits} бит
            </span>
          </div>
        </div>

        {/* Mode toggle */}
        <div className="mb-3 grid grid-cols-2 gap-1 rounded-xl bg-slate-100 p-1 dark:bg-slate-800">
          <button
            onClick={() => updateOpt("mode", "random")}
            className={`rounded-lg py-1 text-xs font-semibold transition ${
              opts.mode === "random"
                ? "bg-white text-indigo-600 shadow-sm dark:bg-slate-900 dark:text-indigo-400"
                : "text-slate-600 dark:text-slate-400"
            }`}
          >
            Случайный
          </button>
          <button
            onClick={() => updateOpt("mode", "passphrase")}
            className={`rounded-lg py-1 text-xs font-semibold transition ${
              opts.mode === "passphrase"
                ? "bg-white text-indigo-600 shadow-sm dark:bg-slate-900 dark:text-indigo-400"
                : "text-slate-600 dark:text-slate-400"
            }`}
          >
            Фраза из слов
          </button>
        </div>

        {opts.mode === "random" ? (
          <div className="space-y-2.5">
            <div>
              <div className="mb-0.5 flex justify-between text-xs font-medium">
                <span>Длина пароля</span>
                <span className="font-mono font-semibold text-indigo-600 dark:text-indigo-400">
                  {opts.length}
                </span>
              </div>
              <input
                type="range"
                min={4}
                max={48}
                value={opts.length}
                onChange={(e) => updateOpt("length", Number(e.target.value))}
                className="w-full accent-indigo-600"
              />
            </div>

            <div className="grid grid-cols-2 gap-1.5">
              {[
                { key: "lowercase", label: "a–z строч." },
                { key: "uppercase", label: "A–Z загл." },
                { key: "digits", label: "0–9 цифры" },
                { key: "symbols", label: "!@# спец." },
              ].map((item) => (
                <label
                  key={item.key}
                  className="flex cursor-pointer items-center gap-2 rounded-xl border border-slate-200 px-2.5 py-1.5 text-xs font-medium dark:border-slate-800"
                >
                  <input
                    type="checkbox"
                    checked={Boolean(opts[item.key as keyof GeneratorOptions])}
                    onChange={(e) =>
                      updateOpt(
                        item.key as keyof GeneratorOptions,
                        e.target.checked as never
                      )
                    }
                    className="shrink-0 accent-indigo-600"
                  />
                  <span className="truncate">{item.label}</span>
                </label>
              ))}
            </div>

            <label className="flex cursor-pointer items-center gap-2 text-[11px] text-slate-600 dark:text-slate-400">
              <input
                type="checkbox"
                checked={opts.excludeAmbiguous}
                onChange={(e) => updateOpt("excludeAmbiguous", e.target.checked)}
                className="shrink-0 accent-indigo-600"
              />
              Без похожих символов (0/O, 1/l/I)
            </label>
          </div>
        ) : (
          <div className="space-y-2.5">
            <div>
              <div className="mb-0.5 flex justify-between text-xs font-medium">
                <span>Количество слов</span>
                <span className="font-mono font-semibold text-indigo-600 dark:text-indigo-400">
                  {opts.wordCount}
                </span>
              </div>
              <input
                type="range"
                min={2}
                max={7}
                value={opts.wordCount}
                onChange={(e) => updateOpt("wordCount", Number(e.target.value))}
                className="w-full accent-indigo-600"
              />
            </div>
            <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-600 dark:text-slate-400">
              <input
                type="checkbox"
                checked={opts.digits}
                onChange={(e) => updateOpt("digits", e.target.checked)}
                className="shrink-0 accent-indigo-600"
              />
              Добавить 2 цифры в конце
            </label>
          </div>
        )}

        {/* Actions */}
        <div className="mt-4 flex gap-2">
          <button
            onClick={async () => {
              await copyWithTimer(result, "Пароль", true);
              setCopied(true);
            }}
            className="flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 sm:text-sm dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            {copied ? (
              <Check className="h-4 w-4 text-emerald-500" />
            ) : (
              <Copy className="h-4 w-4" />
            )}
            {copied ? "Скопирован" : "Копировать"}
          </button>
          {onApply && (
            <button
              onClick={() => {
                onApply(result);
                onClose();
              }}
              className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-indigo-600 py-2 text-xs font-semibold text-white transition hover:bg-indigo-500 sm:text-sm"
            >
              {applyLabel}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
