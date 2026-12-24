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
}

export function PasswordGeneratorModal({ open, onClose, onApply }: Props) {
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
    // Prevent unchecking the very last character pool in random mode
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
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm">
      <div className="w-full max-w-md rounded-3xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-slate-800 dark:bg-slate-900">
        <div className="mb-4 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Wand2 className="h-5 w-5 text-indigo-500" />
            <h2 className="text-lg font-bold">Генератор паролей</h2>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Quick presets */}
        <div className="mb-3 grid grid-cols-4 gap-1.5">
          {PASSWORD_PRESETS.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => applyPreset(p.id, p.options)}
              className={`rounded-xl border px-2 py-2 text-center transition ${
                activePreset === p.id
                  ? "border-indigo-500 bg-indigo-50 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300"
                  : "border-slate-200 text-slate-700 hover:bg-slate-50 dark:border-slate-800 dark:text-slate-300 dark:hover:bg-slate-800"
              }`}
            >
              <div className="text-xs font-semibold">{p.label}</div>
              <div className="text-[10px] text-slate-400">{p.hint}</div>
            </button>
          ))}
        </div>

        <div className="mb-3 rounded-2xl border border-slate-200 bg-slate-50 p-3.5 dark:border-slate-800 dark:bg-slate-950">
          <div className="flex items-center justify-between gap-2">
            <code className="break-all font-mono text-base font-semibold tracking-wide text-slate-900 dark:text-slate-100">
              {result}
            </code>
            <button
              onClick={() => regen()}
              title="Сгенерировать новый"
              className="shrink-0 rounded-xl p-2 text-slate-500 transition hover:bg-slate-200 dark:hover:bg-slate-800"
            >
              <RefreshCw className="h-4 w-4" />
            </button>
          </div>
          <div className="mt-3 flex items-center gap-2">
            <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
              <div
                className={`h-full transition-all ${strengthColor}`}
                style={{ width: `${Math.min(100, (strength.score / 4) * 100)}%` }}
              />
            </div>
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              {strength.label} ({strength.bits} бит)
            </span>
          </div>
        </div>

        <div className="mb-4 grid grid-cols-2 gap-1 rounded-xl bg-slate-100 p-1 dark:bg-slate-800">
          <button
            onClick={() => updateOpt("mode", "random")}
            className={`rounded-lg py-1.5 text-xs font-semibold transition ${
              opts.mode === "random"
                ? "bg-white text-indigo-600 shadow-sm dark:bg-slate-900 dark:text-indigo-400"
                : "text-slate-600 dark:text-slate-400"
            }`}
          >
            Случайный
          </button>
          <button
            onClick={() => updateOpt("mode", "passphrase")}
            className={`rounded-lg py-1.5 text-xs font-semibold transition ${
              opts.mode === "passphrase"
                ? "bg-white text-indigo-600 shadow-sm dark:bg-slate-900 dark:text-indigo-400"
                : "text-slate-600 dark:text-slate-400"
            }`}
          >
            Запоминаемая фраза
          </button>
        </div>

        {opts.mode === "random" ? (
          <div className="space-y-3">
            <div>
              <div className="mb-1 flex justify-between text-xs font-medium">
                <span>Длина пароля</span>
                <span className="font-mono text-indigo-600 dark:text-indigo-400">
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

            <div className="grid grid-cols-2 gap-2 text-sm">
              {[
                { key: "lowercase", label: "a–z строчные" },
                { key: "uppercase", label: "A–Z заглавные" },
                { key: "digits", label: "0–9 цифры" },
                { key: "symbols", label: "!@# символы" },
              ].map((item) => (
                <label
                  key={item.key}
                  className="flex cursor-pointer items-center gap-2 rounded-xl border border-slate-200 px-3 py-2 text-xs font-medium dark:border-slate-800"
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
                    className="accent-indigo-600"
                  />
                  {item.label}
                </label>
              ))}
            </div>

            <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-600 dark:text-slate-400">
              <input
                type="checkbox"
                checked={opts.excludeAmbiguous}
                onChange={(e) => updateOpt("excludeAmbiguous", e.target.checked)}
                className="accent-indigo-600"
              />
              Исключить похожие символы (0/O, 1/l/I)
            </label>
          </div>
        ) : (
          <div className="space-y-3">
            <div>
              <div className="mb-1 flex justify-between text-xs font-medium">
                <span>Количество слов</span>
                <span className="font-mono text-indigo-600 dark:text-indigo-400">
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
                className="accent-indigo-600"
              />
              Добавить 2 цифры в конце
            </label>
          </div>
        )}

        <div className="mt-5 flex gap-2">
          <button
            onClick={async () => {
              await copyWithTimer(result, "Пароль", true);
              setCopied(true);
            }}
            className="flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white py-2.5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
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
              className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-indigo-600 py-2.5 text-sm font-semibold text-white transition hover:bg-indigo-500"
            >
              Подставить
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
