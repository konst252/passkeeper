import { useEffect, useMemo, useRef, useState } from "react";
import {
  Search,
  Plus,
  Copy,
  Eye,
  EyeOff,
  Lock,
  Settings,
  Wand2,
  Upload,
  Star,
  Folder,
  FolderPlus,
  Trash2,
  Edit3,
  ExternalLink,
  AlertTriangle,
  ArrowLeft,
  History,
  Check,
  X,
  Shield,
  Repeat,
} from "lucide-react";
import { useVaultStore } from "./store/useVaultStore";
import { LockScreen } from "./components/LockScreen";
import { SyncBadge } from "./components/SyncBadge";
import { PasswordGeneratorModal } from "./components/PasswordGeneratorModal";
import { ImportModal } from "./components/ImportModal";
import { SettingsModal } from "./components/SettingsModal";
import { evaluatePassword } from "./utils/passwordGen";
import { openExternalUrl } from "./utils/api";
import type { Entry } from "./types/vault";

export default function App() {
  const {
    initialized,
    unlocked,
    vault,
    settings,
    activeSectionId,
    specialFilter,
    selectedEntryId,
    searchQuery,
    toasts,
    init,
    lock,
    syncNow,
    setActiveSection,
    setSpecialFilter,
    setSelectedEntry,
    setSearchQuery,
    copyWithTimer,
    dismissToast,
    addSection,
    renameSection,
    deleteSection,
    addEntry,
    updateEntry,
    deleteEntry,
    moveEntry,
  } = useVaultStore();

  const [genOpen, setGenOpen] = useState(false);
  const [genApplyMode, setGenApplyMode] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const [showPw, setShowPw] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [copiedField, setCopiedField] = useState<string | null>(null);

  const [newSectionModal, setNewSectionModal] = useState(false);
  const [renameSectionId, setRenameSectionId] = useState<string | null>(null);
  const [sectionDraft, setSectionDraft] = useState("");

  const searchRef = useRef<HTMLInputElement>(null);
  const idleRef = useRef<number>(Date.now());

  useEffect(() => {
    void init();
  }, [init]);

  // Apply light/dark/system theme
  useEffect(() => {
    const mode = settings?.theme ?? "system";
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const apply = () => {
      const dark = mode === "dark" || (mode === "system" && mq.matches);
      document.documentElement.classList.toggle("dark", dark);
    };
    apply();
    mq.addEventListener("change", apply);
    return () => mq.removeEventListener("change", apply);
  }, [settings?.theme]);

  // Auto-sync on focus / resume and interval
  useEffect(() => {
    if (!unlocked || !settings || settings.sync.mode === "none") return;
    const onFocus = () => {
      void syncNow(true);
    };
    const onVis = () => {
      if (document.visibilityState === "visible") void syncNow(true);
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVis);
    const interval = setInterval(
      () => void syncNow(true),
      Math.max(15, settings.sync.autoSyncIntervalSec) * 1000
    );
    return () => {
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVis);
      clearInterval(interval);
    };
  }, [unlocked, settings, syncNow]);

  // Auto-lock on idle
  useEffect(() => {
    if (!unlocked || !settings || settings.autoLockMinutes <= 0) return;
    const bump = () => {
      idleRef.current = Date.now();
    };
    window.addEventListener("mousemove", bump);
    window.addEventListener("keydown", bump);
    window.addEventListener("touchstart", bump);
    const timer = setInterval(() => {
      if (Date.now() - idleRef.current > settings.autoLockMinutes * 60_000) {
        void lock();
      }
    }, 10_000);
    return () => {
      window.removeEventListener("mousemove", bump);
      window.removeEventListener("keydown", bump);
      window.removeEventListener("touchstart", bump);
      clearInterval(timer);
    };
  }, [unlocked, settings, lock]);

  // Keyboard shortcuts
  useEffect(() => {
    if (!unlocked) return;
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      const k = e.key.toLowerCase();
      if (k === "f") {
        e.preventDefault();
        searchRef.current?.focus();
      } else if (k === "n") {
        e.preventDefault();
        void addEntry();
      } else if (k === "g") {
        e.preventDefault();
        setGenApplyMode(false);
        setGenOpen(true);
      } else if (k === "l") {
        e.preventDefault();
        void lock();
      } else if (k === "s") {
        e.preventDefault();
        void syncNow(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [unlocked, addEntry, lock, syncNow]);

  // Reset password reveal on entry change
  useEffect(() => {
    setShowPw(false);
    setShowHistory(false);
  }, [selectedEntryId]);

  const sections = useMemo(
    () => (vault?.sections ?? []).filter((s) => !s.deletedAt),
    [vault]
  );

  const activeEntriesAll = useMemo(
    () => (vault?.entries ?? []).filter((e) => !e.deletedAt),
    [vault]
  );

  const passwordCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const e of activeEntriesAll) {
      if (!e.password) continue;
      map.set(e.password, (map.get(e.password) ?? 0) + 1);
    }
    return map;
  }, [activeEntriesAll]);

  const weakCount = useMemo(
    () =>
      activeEntriesAll.filter(
        (e) => e.password && evaluatePassword(e.password).score <= 1
      ).length,
    [activeEntriesAll]
  );

  const reusedCount = useMemo(
    () =>
      activeEntriesAll.filter(
        (e) => e.password && (passwordCounts.get(e.password) ?? 0) > 1
      ).length,
    [activeEntriesAll, passwordCounts]
  );

  const favoritesCount = useMemo(
    () => activeEntriesAll.filter((e) => e.favorite).length,
    [activeEntriesAll]
  );

  const filteredEntries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return activeEntriesAll.filter((e) => {
      if (q) {
        const secName = sections.find((s) => s.id === e.sectionId)?.name ?? "";
        return [secName, e.title, e.login, e.url, e.email, e.notes].some((f) =>
          (f || "").toLowerCase().includes(q)
        );
      }
      if (specialFilter === "favorites") return e.favorite;
      if (specialFilter === "weak")
        return Boolean(e.password) && evaluatePassword(e.password).score <= 1;
      if (specialFilter === "reused")
        return Boolean(e.password) && (passwordCounts.get(e.password) ?? 0) > 1;
      if (activeSectionId) return e.sectionId === activeSectionId;
      return true;
    });
  }, [activeEntriesAll, searchQuery, specialFilter, activeSectionId, sections, passwordCounts]);

  const selectedEntry = useMemo(
    () => activeEntriesAll.find((e) => e.id === selectedEntryId) ?? null,
    [activeEntriesAll, selectedEntryId]
  );

  const [draft, setDraft] = useState<Entry | null>(null);
  useEffect(() => {
    setDraft(selectedEntry ? { ...selectedEntry } : null);
  }, [selectedEntry]);

  const commitDraft = async (next: Entry) => {
    setDraft(next);
    await updateEntry(next);
  };

  const quickCopy = async (field: string, value: string, label: string, secret = false) => {
    if (!value) return;
    await copyWithTimer(value, label, secret);
    setCopiedField(field);
    setTimeout(() => setCopiedField(null), 1500);
  };

  const handleSaveSectionModal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sectionDraft.trim()) return;
    if (renameSectionId) {
      await renameSection(renameSectionId, sectionDraft);
    } else {
      await addSection(sectionDraft);
    }
    setSectionDraft("");
    setNewSectionModal(false);
    setRenameSectionId(null);
  };

  if (!initialized) {
    return (
      <div className="flex h-full items-center justify-center bg-slate-50 dark:bg-slate-950">
        <Shield className="h-10 w-10 animate-pulse text-indigo-500" />
      </div>
    );
  }

  if (!unlocked) {
    return (
      <>
        <LockScreen />
        <ToastStack toasts={toasts} onDismiss={dismissToast} />
      </>
    );
  }

  const strength = draft ? evaluatePassword(draft.password) : null;

  return (
    <div className="safe-top safe-bottom flex h-full w-full flex-col bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      {/* Top Bar */}
      <header className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-slate-200 bg-white px-3 sm:px-4 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center gap-2">
          <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-600 to-cyan-500 text-white shadow-sm">
            <Shield className="h-4 w-4" />
          </div>
          <span className="hidden text-base font-bold tracking-tight sm:inline">
            PassKeeper
          </span>
        </div>

        <div className="relative mx-1 max-w-md flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            ref={searchRef}
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Поиск по всем паролям..."
            className="w-full rounded-xl border border-slate-200 bg-slate-100/80 py-1.5 pl-9 pr-8 text-sm outline-none transition focus:border-indigo-500 focus:bg-white focus:ring-2 focus:ring-indigo-500/20 dark:border-slate-700 dark:bg-slate-800 dark:focus:bg-slate-950"
          />
          {searchQuery && (
            <button
              onClick={() => setSearchQuery("")}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          <SyncBadge onOpenSettings={() => setSettingsOpen(true)} />
          <button
            onClick={() => {
              setGenApplyMode(false);
              setGenOpen(true);
            }}
            title="Генератор паролей (Ctrl+G)"
            className="rounded-xl p-2 text-slate-600 transition hover:bg-slate-100 hover:text-indigo-600 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            <Wand2 className="h-4 w-4" />
          </button>
          <button
            onClick={() => setImportOpen(true)}
            title="Импорт из PK v2.7.6"
            className="hidden rounded-xl p-2 text-slate-600 transition hover:bg-slate-100 hover:text-indigo-600 sm:flex dark:text-slate-300 dark:hover:bg-slate-800"
          >
            <Upload className="h-4 w-4" />
          </button>
          <button
            onClick={() => setSettingsOpen(true)}
            title="Настройки"
            className="rounded-xl p-2 text-slate-600 transition hover:bg-slate-100 hover:text-indigo-600 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            <Settings className="h-4 w-4" />
          </button>
          <button
            onClick={() => void lock()}
            title="Заблокировать (Ctrl+L)"
            className="rounded-xl p-2 text-slate-600 transition hover:bg-red-50 hover:text-red-600 dark:text-slate-300 dark:hover:bg-red-500/10 dark:hover:text-red-400"
          >
            <Lock className="h-4 w-4" />
          </button>
        </div>
      </header>

      {/* Main Content */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Desktop Sidebar: Sections */}
        <aside className="hidden w-56 shrink-0 flex-col border-r border-slate-200 bg-slate-50/70 md:flex dark:border-slate-800 dark:bg-slate-900/40">
          <div className="space-y-0.5 p-2.5">
            <SidebarItem
              active={specialFilter === "all" && activeSectionId === null}
              icon={<Shield className="h-4 w-4" />}
              label="Все записи"
              count={activeEntriesAll.length}
              onClick={() => setSpecialFilter("all")}
            />
            <SidebarItem
              active={specialFilter === "favorites"}
              icon={<Star className="h-4 w-4 text-amber-500" />}
              label="Избранное"
              count={favoritesCount}
              onClick={() => setSpecialFilter("favorites")}
            />
            {weakCount > 0 && (
              <SidebarItem
                active={specialFilter === "weak"}
                icon={<AlertTriangle className="h-4 w-4 text-red-500" />}
                label="Слабые пароли"
                count={weakCount}
                onClick={() => setSpecialFilter("weak")}
              />
            )}
            {reusedCount > 0 && (
              <SidebarItem
                active={specialFilter === "reused"}
                icon={<Repeat className="h-4 w-4 text-orange-500" />}
                label="Повторяющиеся"
                count={reusedCount}
                onClick={() => setSpecialFilter("reused")}
              />
            )}
          </div>

          <div className="mt-1 flex items-center justify-between px-4 py-1.5">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Разделы
            </span>
            <button
              onClick={() => {
                setRenameSectionId(null);
                setSectionDraft("");
                setNewSectionModal(true);
              }}
              title="Новый раздел"
              className="rounded-lg p-1 text-slate-400 hover:bg-slate-200 hover:text-indigo-600 dark:hover:bg-slate-800"
            >
              <FolderPlus className="h-4 w-4" />
            </button>
          </div>

          <div className="flex-1 space-y-0.5 overflow-y-auto px-2.5 pb-4">
            {sections.map((s) => {
              const count = activeEntriesAll.filter((e) => e.sectionId === s.id).length;
              const active = activeSectionId === s.id && !searchQuery;
              return (
                <div
                  key={s.id}
                  className={`group flex items-center justify-between rounded-xl px-2.5 py-2 text-sm transition ${
                    active
                      ? "bg-indigo-600 text-white shadow-sm"
                      : "text-slate-700 hover:bg-slate-200/70 dark:text-slate-300 dark:hover:bg-slate-800"
                  }`}
                >
                  <button
                    onClick={() => setActiveSection(s.id)}
                    className="flex min-w-0 flex-1 items-center gap-2 text-left"
                  >
                    <Folder
                      className={`h-4 w-4 shrink-0 ${
                        active ? "text-indigo-200" : "text-slate-400"
                      }`}
                    />
                    <span className="truncate font-medium">{s.name}</span>
                  </button>
                  <div className="ml-1 flex items-center gap-0.5">
                    <span
                      className={`text-xs group-hover:hidden ${
                        active ? "text-indigo-100" : "text-slate-400"
                      }`}
                    >
                      {count}
                    </span>
                    <button
                      onClick={() => {
                        setRenameSectionId(s.id);
                        setSectionDraft(s.name);
                        setNewSectionModal(true);
                      }}
                      title="Переименовать"
                      className="hidden rounded p-0.5 hover:bg-black/10 group-hover:inline-flex"
                    >
                      <Edit3 className="h-3.5 w-3.5" />
                    </button>
                    {sections.length > 1 && (
                      <button
                        onClick={() => {
                          if (
                            confirm(
                              `Удалить раздел «${s.name}» и все записи внутри (${count})?`
                            )
                          ) {
                            void deleteSection(s.id);
                          }
                        }}
                        title="Удалить раздел"
                        className="hidden rounded p-0.5 hover:bg-red-500/20 group-hover:inline-flex"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </aside>

        {/* Entry List Column (full-width on mobile when nothing selected) */}
        <section
          className={`${
            selectedEntry ? "hidden md:flex" : "flex"
          } w-full flex-col border-r border-slate-200 bg-white md:w-80 md:shrink-0 dark:border-slate-800 dark:bg-slate-900/80`}
        >
          {/* Mobile horizontal section pills */}
          <div className="flex gap-1.5 overflow-x-auto border-b border-slate-200 px-3 py-2 md:hidden dark:border-slate-800">
            <button
              onClick={() => setSpecialFilter("all")}
              className={`shrink-0 rounded-full px-3 py-1 text-xs font-semibold ${
                specialFilter === "all" && activeSectionId === null
                  ? "bg-indigo-600 text-white"
                  : "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300"
              }`}
            >
              Все ({activeEntriesAll.length})
            </button>
            <button
              onClick={() => setSpecialFilter("favorites")}
              className={`shrink-0 rounded-full px-3 py-1 text-xs font-semibold ${
                specialFilter === "favorites"
                  ? "bg-amber-500 text-white"
                  : "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300"
              }`}
            >
              ★ ({favoritesCount})
            </button>
            {sections.map((s) => (
              <button
                key={s.id}
                onClick={() => setActiveSection(s.id)}
                className={`shrink-0 rounded-full px-3 py-1 text-xs font-semibold ${
                  activeSectionId === s.id
                    ? "bg-indigo-600 text-white"
                    : "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300"
                }`}
              >
                {s.name}
              </button>
            ))}
          </div>

          <div className="flex items-center justify-between border-b border-slate-100 px-3.5 py-2.5 dark:border-slate-800/80">
            <span className="truncate text-xs font-semibold text-slate-500 dark:text-slate-400">
              {searchQuery
                ? `Найдено: ${filteredEntries.length}`
                : activeSectionId
                ? sections.find((s) => s.id === activeSectionId)?.name ?? "Раздел"
                : specialFilter === "favorites"
                ? "Избранное"
                : specialFilter === "weak"
                ? "Слабые пароли"
                : specialFilter === "reused"
                ? "Повторяющиеся"
                : "Все записи"}
            </span>
            <button
              onClick={() => void addEntry()}
              className="flex items-center gap-1 rounded-xl bg-indigo-600 px-2.5 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:bg-indigo-500"
            >
              <Plus className="h-3.5 w-3.5" />
              Добавить
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-2">
            {filteredEntries.length === 0 ? (
              <div className="flex h-full flex-col items-center justify-center p-6 text-center text-slate-400">
                <Shield className="mb-2 h-8 w-8 opacity-40" />
                <p className="text-sm font-medium">Записей пока нет</p>
                <p className="mt-1 text-xs">
                  Нажмите «Добавить» или импортируйте Outfile.html
                </p>
              </div>
            ) : (
              <div className="space-y-1">
                {filteredEntries.map((entry) => {
                  const isSel = entry.id === selectedEntryId;
                  const isWeak =
                    entry.password && evaluatePassword(entry.password).score <= 1;
                  return (
                    <div
                      key={entry.id}
                      onClick={() => setSelectedEntry(entry.id)}
                      className={`group flex cursor-pointer items-center justify-between gap-2 rounded-2xl border p-3 transition ${
                        isSel
                          ? "border-indigo-500/40 bg-indigo-50/80 dark:border-indigo-500/40 dark:bg-indigo-500/15"
                          : "border-transparent hover:bg-slate-100/80 dark:hover:bg-slate-800/60"
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-sm font-semibold">
                            {entry.title || "Без названия"}
                          </span>
                          {entry.favorite && (
                            <Star className="h-3.5 w-3.5 shrink-0 fill-amber-400 text-amber-400" />
                          )}
                          {isWeak && (
                            <AlertTriangle
                              className="h-3.5 w-3.5 shrink-0 text-red-500"
                              aria-label="Слабый пароль"
                            />
                          )}
                        </div>
                        <div className="truncate text-xs text-slate-500 dark:text-slate-400">
                          {entry.login || entry.email || entry.url || "—"}
                        </div>
                      </div>
                      <button
                        onClick={(ev) => {
                          ev.stopPropagation();
                          void quickCopy(
                            `list-${entry.id}`,
                            entry.password,
                            "Пароль",
                            true
                          );
                        }}
                        title="Быстро скопировать пароль"
                        className="shrink-0 rounded-xl p-2 text-slate-400 transition hover:bg-white hover:text-indigo-600 dark:hover:bg-slate-700"
                      >
                        {copiedField === `list-${entry.id}` ? (
                          <Check className="h-4 w-4 text-emerald-500" />
                        ) : (
                          <Copy className="h-4 w-4" />
                        )}
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </section>

        {/* Entry Detail / Editor */}
        <main
          className={`${
            selectedEntry ? "flex" : "hidden md:flex"
          } min-w-0 flex-1 flex-col overflow-y-auto bg-slate-50/50 dark:bg-slate-950`}
        >
          {draft ? (
            <div className="mx-auto w-full max-w-2xl p-4 sm:p-6">
              <div className="mb-4 flex items-center justify-between gap-2">
                <button
                  onClick={() => setSelectedEntry(null)}
                  className="flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold md:hidden dark:border-slate-700 dark:bg-slate-800"
                >
                  <ArrowLeft className="h-4 w-4" />
                  Назад
                </button>
                <div className="hidden md:block">
                  <select
                    value={draft.sectionId}
                    onChange={(e) => void moveEntry(draft.id, e.target.value)}
                    className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-600 outline-none focus:border-indigo-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300"
                  >
                    {sections.map((s) => (
                      <option key={s.id} value={s.id}>
                        Раздел: {s.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    onClick={() =>
                      void commitDraft({ ...draft, favorite: !draft.favorite })
                    }
                    title="В избранное"
                    className="rounded-xl border border-slate-200 bg-white p-2 transition hover:bg-amber-50 dark:border-slate-800 dark:bg-slate-900"
                  >
                    <Star
                      className={`h-4 w-4 ${
                        draft.favorite
                          ? "fill-amber-400 text-amber-400"
                          : "text-slate-400"
                      }`}
                    />
                  </button>
                  <button
                    onClick={() => {
                      if (confirm(`Удалить «${draft.title}»?`)) {
                        void deleteEntry(draft.id);
                      }
                    }}
                    title="Удалить запись"
                    className="rounded-xl border border-slate-200 bg-white p-2 text-slate-400 transition hover:border-red-200 hover:bg-red-50 hover:text-red-600 dark:border-slate-800 dark:bg-slate-900 dark:hover:bg-red-500/10"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>

              <div className="space-y-4 rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6 dark:border-slate-800 dark:bg-slate-900">
                <FieldRow
                  label="Аккаунт / Название"
                  value={draft.title}
                  onChange={(v) => void commitDraft({ ...draft, title: v })}
                  onCopy={() => void quickCopy("title", draft.title, "Название")}
                  copied={copiedField === "title"}
                  placeholder="Например: Яндекс, Форум, Госуслуги"
                />

                <FieldRow
                  label="Логин"
                  value={draft.login}
                  onChange={(v) => void commitDraft({ ...draft, login: v })}
                  onCopy={() => void quickCopy("login", draft.login, "Логин")}
                  copied={copiedField === "login"}
                  placeholder="Имя пользователя"
                />

                <div>
                  <div className="mb-1 flex items-center justify-between">
                    <label className="text-xs font-medium text-slate-500 dark:text-slate-400">
                      Пароль
                    </label>
                    {strength && draft.password && (
                      <span
                        className={`text-[11px] font-semibold ${
                          strength.score <= 1
                            ? "text-red-500"
                            : strength.score === 2
                            ? "text-amber-500"
                            : strength.score === 3
                            ? "text-blue-500"
                            : "text-emerald-500"
                        }`}
                      >
                        {strength.label} • {strength.bits} бит
                      </span>
                    )}
                  </div>
                  <div className="flex gap-1.5">
                    <div className="relative flex-1">
                      <input
                        type={showPw ? "text" : "password"}
                        value={draft.password}
                        onChange={(e) =>
                          void commitDraft({ ...draft, password: e.target.value })
                        }
                        placeholder="Введите или сгенерируйте пароль"
                        className="w-full rounded-xl border border-slate-200 bg-slate-50/70 py-2.5 pl-3.5 pr-10 font-mono text-sm outline-none transition focus:border-indigo-500 focus:bg-white focus:ring-2 focus:ring-indigo-500/20 dark:border-slate-700 dark:bg-slate-950"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPw((v) => !v)}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-lg p-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                      >
                        {showPw ? (
                          <EyeOff className="h-4 w-4" />
                        ) : (
                          <Eye className="h-4 w-4" />
                        )}
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setGenApplyMode(true);
                        setGenOpen(true);
                      }}
                      title="Сгенерировать надёжный пароль"
                      className="rounded-xl border border-slate-200 bg-slate-50 px-3 text-slate-600 transition hover:border-indigo-400 hover:text-indigo-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                    >
                      <Wand2 className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void quickCopy("password", draft.password, "Пароль", true)
                      }
                      title="Скопировать пароль"
                      className="rounded-xl bg-indigo-600 px-3 text-white transition hover:bg-indigo-500"
                    >
                      {copiedField === "password" ? (
                        <Check className="h-4 w-4" />
                      ) : (
                        <Copy className="h-4 w-4" />
                      )}
                    </button>
                  </div>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-500 dark:text-slate-400">
                    Web / Сайт
                  </label>
                  <div className="flex gap-1.5">
                    <input
                      value={draft.url}
                      onChange={(e) =>
                        void commitDraft({ ...draft, url: e.target.value })
                      }
                      placeholder="https://example.com"
                      className="flex-1 rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 text-sm outline-none transition focus:border-indigo-500 focus:bg-white focus:ring-2 focus:ring-indigo-500/20 dark:border-slate-700 dark:bg-slate-950"
                    />
                    {draft.url && (
                      <button
                        type="button"
                        onClick={() => void openExternalUrl(draft.url)}
                        title="Открыть в браузере"
                        className="rounded-xl border border-slate-200 bg-slate-50 px-3 text-slate-600 hover:border-indigo-400 hover:text-indigo-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                      >
                        <ExternalLink className="h-4 w-4" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void quickCopy("url", draft.url, "Адрес сайта")}
                      className="rounded-xl border border-slate-200 bg-slate-50 px-3 text-slate-600 hover:border-indigo-400 hover:text-indigo-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                    >
                      {copiedField === "url" ? (
                        <Check className="h-4 w-4 text-emerald-500" />
                      ) : (
                        <Copy className="h-4 w-4" />
                      )}
                    </button>
                  </div>
                </div>

                <FieldRow
                  label="E-mail"
                  value={draft.email}
                  onChange={(v) => void commitDraft({ ...draft, email: v })}
                  onCopy={() => void quickCopy("email", draft.email, "E-mail")}
                  copied={copiedField === "email"}
                  placeholder="name@example.com"
                />

                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-500 dark:text-slate-400">
                    Комментарий
                  </label>
                  <textarea
                    rows={4}
                    value={draft.notes}
                    onChange={(e) =>
                      void commitDraft({ ...draft, notes: e.target.value })
                    }
                    placeholder="Дополнительные заметки, контрольные вопросы..."
                    className="w-full resize-y rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 text-sm outline-none transition focus:border-indigo-500 focus:bg-white focus:ring-2 focus:ring-indigo-500/20 dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>

                {/* Mobile section switcher */}
                <div className="md:hidden">
                  <label className="mb-1 block text-xs font-medium text-slate-500">
                    Раздел
                  </label>
                  <select
                    value={draft.sectionId}
                    onChange={(e) => void moveEntry(draft.id, e.target.value)}
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                  >
                    {sections.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>

                {draft.history.length > 0 && (
                  <div className="border-t border-slate-100 pt-3 dark:border-slate-800">
                    <button
                      type="button"
                      onClick={() => setShowHistory((v) => !v)}
                      className="flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-indigo-600"
                    >
                      <History className="h-3.5 w-3.5" />
                      История паролей ({draft.history.length})
                    </button>
                    {showHistory && (
                      <div className="mt-2 space-y-1.5">
                        {draft.history.map((h, i) => (
                          <div
                            key={`${h.changedAt}-${i}`}
                            className="flex items-center justify-between rounded-xl bg-slate-50 px-3 py-2 text-xs dark:bg-slate-950"
                          >
                            <span className="font-mono text-slate-500">
                              {showPw ? h.password : "••••••••••"}
                            </span>
                            <div className="flex items-center gap-2">
                              <span className="text-[11px] text-slate-400">
                                {new Date(h.changedAt).toLocaleDateString("ru-RU")}
                              </span>
                              <button
                                onClick={() =>
                                  void quickCopy(
                                    `hist-${i}`,
                                    h.password,
                                    "Старый пароль",
                                    true
                                  )
                                }
                                className="text-indigo-600 hover:underline"
                              >
                                Коп.
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                <div className="text-right text-[11px] text-slate-400">
                  Обновлено: {new Date(draft.updatedAt).toLocaleString("ru-RU")}
                </div>
              </div>
            </div>
          ) : (
            <div className="flex h-full flex-col items-center justify-center p-8 text-center text-slate-400">
              <div className="mb-3 flex h-16 w-16 items-center justify-center rounded-3xl bg-slate-200/60 dark:bg-slate-800/60">
                <Shield className="h-8 w-8" />
              </div>
              <p className="text-base font-semibold text-slate-600 dark:text-slate-300">
                Выберите запись или создайте новую
              </p>
              <p className="mt-1 text-xs">
                Ctrl+F — поиск • Ctrl+N — новая запись • Ctrl+G — генератор
              </p>
            </div>
          )}
        </main>
      </div>

      {/* Add/Rename Section Modal */}
      {newSectionModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm">
          <form
            onSubmit={handleSaveSectionModal}
            className="w-full max-w-sm rounded-3xl border border-slate-200 bg-white p-5 shadow-2xl dark:border-slate-800 dark:bg-slate-900"
          >
            <h3 className="mb-3 text-base font-bold">
              {renameSectionId ? "Переименовать раздел" : "Новый раздел"}
            </h3>
            <input
              autoFocus
              required
              value={sectionDraft}
              onChange={(e) => setSectionDraft(e.target.value)}
              placeholder="Например: Банки, Форумы, Почта"
              className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm outline-none focus:border-indigo-500 dark:border-slate-700 dark:bg-slate-950"
            />
            <div className="mt-4 flex gap-2">
              <button
                type="button"
                onClick={() => setNewSectionModal(false)}
                className="flex-1 rounded-xl border border-slate-300 py-2 text-sm dark:border-slate-700"
              >
                Отмена
              </button>
              <button
                type="submit"
                className="flex-1 rounded-xl bg-indigo-600 py-2 text-sm font-semibold text-white hover:bg-indigo-500"
              >
                Сохранить
              </button>
            </div>
          </form>
        </div>
      )}

      <PasswordGeneratorModal
        open={genOpen}
        onClose={() => setGenOpen(false)}
        onApply={
          genApplyMode && draft
            ? (pw) => void commitDraft({ ...draft, password: pw })
            : undefined
        }
      />
      <ImportModal open={importOpen} onClose={() => setImportOpen(false)} />
      <SettingsModal open={settingsOpen} onClose={() => setSettingsOpen(false)} />
      <ToastStack toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}

function SidebarItem({
  active,
  icon,
  label,
  count,
  onClick,
}: {
  active: boolean;
  icon: React.ReactNode;
  label: string;
  count: number;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      className={`flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-sm transition ${
        active
          ? "bg-indigo-600 font-semibold text-white shadow-sm"
          : "text-slate-700 hover:bg-slate-200/70 dark:text-slate-300 dark:hover:bg-slate-800"
      }`}
    >
      <span className="flex items-center gap-2 truncate">
        {icon}
        <span className="truncate">{label}</span>
      </span>
      <span
        className={`text-xs ${active ? "text-indigo-100" : "text-slate-400"}`}
      >
        {count}
      </span>
    </button>
  );
}

function FieldRow({
  label,
  value,
  onChange,
  onCopy,
  copied,
  placeholder,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  onCopy: () => void;
  copied: boolean;
  placeholder?: string;
}) {
  return (
    <div>
      <label className="mb-1 block text-xs font-medium text-slate-500 dark:text-slate-400">
        {label}
      </label>
      <div className="flex gap-1.5">
        <input
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          className="flex-1 rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 text-sm outline-none transition focus:border-indigo-500 focus:bg-white focus:ring-2 focus:ring-indigo-500/20 dark:border-slate-700 dark:bg-slate-950"
        />
        <button
          type="button"
          onClick={onCopy}
          title="Скопировать"
          className="rounded-xl border border-slate-200 bg-slate-50 px-3 text-slate-600 transition hover:border-indigo-400 hover:text-indigo-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
        >
          {copied ? (
            <Check className="h-4 w-4 text-emerald-500" />
          ) : (
            <Copy className="h-4 w-4" />
          )}
        </button>
      </div>
    </div>
  );
}

function ToastStack({
  toasts,
  onDismiss,
}: {
  toasts: { id: number; text: string; kind: "info" | "success" | "error" }[];
  onDismiss: (id: number) => void;
}) {
  if (!toasts.length) return null;
  return (
    <div className="pointer-events-none fixed bottom-4 left-1/2 z-[60] flex -translate-x-1/2 flex-col items-center gap-2 px-4">
      {toasts.map((t) => (
        <button
          key={t.id}
          onClick={() => onDismiss(t.id)}
          className={`pointer-events-auto rounded-2xl px-4 py-2 text-xs font-semibold shadow-lg backdrop-blur-md transition ${
            t.kind === "error"
              ? "bg-red-600/95 text-white"
              : t.kind === "success"
              ? "bg-emerald-600/95 text-white"
              : "bg-slate-900/95 text-white dark:bg-slate-100/95 dark:text-slate-900"
          }`}
        >
          {t.text}
        </button>
      ))}
    </div>
  );
}
