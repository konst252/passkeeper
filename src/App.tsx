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
  RefreshCw,
  RotateCcw,
  ChevronDown,
  ListChecks,
} from "lucide-react";
import { useVaultStore } from "./store/useVaultStore";
import { LockScreen } from "./components/LockScreen";
import { SyncBadge } from "./components/SyncBadge";
import { PasswordGeneratorModal } from "./components/PasswordGeneratorModal";
import { ImportModal } from "./components/ImportModal";
import { SettingsModal } from "./components/SettingsModal";
import { CleanupModal } from "./components/CleanupModal";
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
    pendingNewPasswords,
    toasts,
    init,
    lock,
    syncNow,
    setActiveSection,
    setSpecialFilter,
    setSelectedEntry,
    setSearchQuery,
    setPendingNewPassword,
    applyPasswordChange,
    restorePasswordFromHistory,
    copyWithTimer,
    dismissToast,
    toast,
    addSection,
    renameSection,
    deleteSection,
    addEntry,
    updateEntry,
    deleteEntry,
    moveEntry,
  } = useVaultStore();

  const [genOpen, setGenOpen] = useState(false);
  const [genTarget, setGenTarget] = useState<"none" | "field" | "pending">("none");
  const [importOpen, setImportOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [cleanupOpen, setCleanupOpen] = useState(false);

  const [showPw, setShowPw] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [copiedField, setCopiedField] = useState<string | null>(null);

  const [newSectionModal, setNewSectionModal] = useState(false);
  const [renameSectionId, setRenameSectionId] = useState<string | null>(null);
  const [sectionDraft, setSectionDraft] = useState("");
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [mobileSectionSearch, setMobileSectionSearch] = useState("");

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
        void lock(false);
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
        setGenTarget("none");
        setGenOpen(true);
      } else if (k === "l") {
        e.preventDefault();
        void lock(true);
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
  }, [
    activeEntriesAll,
    searchQuery,
    specialFilter,
    activeSectionId,
    sections,
    passwordCounts,
  ]);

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
    await updateEntry(next, false);
  };

  const quickCopy = async (
    field: string,
    value: string,
    label: string,
    secret = false
  ) => {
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
  const hasPendingChange =
    draft !== null && Object.prototype.hasOwnProperty.call(pendingNewPasswords, draft.id);
  const pendingPw = draft && hasPendingChange ? pendingNewPasswords[draft.id] : "";
  const pendingStrength = hasPendingChange ? evaluatePassword(pendingPw) : null;

  return (
    <div className="safe-top safe-bottom flex h-full w-full flex-col bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      {/* Top Bar */}
      <header className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-slate-200 bg-white px-2.5 sm:px-3.5 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center gap-2">
          <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-gradient-to-br from-indigo-600 to-cyan-500 text-white shadow-sm">
            <Shield className="h-4 w-4" />
          </div>
          <span className="text-sm font-bold tracking-tight sm:text-base">
            PassKeeper
          </span>
        </div>

        {/* Desktop search inside header */}
        <div className="relative mx-2 hidden max-w-md flex-1 md:block">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
          <input
            ref={searchRef}
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Поиск по всем паролям..."
            className="w-full rounded-lg border border-slate-200 bg-slate-100/80 py-1.5 pl-8 pr-7 text-xs outline-none transition focus:border-indigo-500 focus:bg-white focus:ring-2 focus:ring-indigo-500/20 dark:border-slate-700 dark:bg-slate-800 dark:focus:bg-slate-950"
          />
          {searchQuery && (
            <button
              onClick={() => setSearchQuery("")}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        <div className="flex items-center gap-1">
          <SyncBadge onOpenSettings={() => setSettingsOpen(true)} />
          <button
            onClick={() => {
              setGenTarget("none");
              setGenOpen(true);
            }}
            title="Генератор паролей (Ctrl+G)"
            className="rounded-lg p-1.5 text-slate-600 transition hover:bg-slate-100 hover:text-indigo-600 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            <Wand2 className="h-4 w-4" />
          </button>
          <button
            onClick={() => setCleanupOpen(true)}
            title="Чистка и проверка сайтов"
            className="rounded-lg p-1.5 text-slate-600 transition hover:bg-slate-100 hover:text-indigo-600 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            <ListChecks className="h-4 w-4" />
          </button>
          <button
            onClick={() => setImportOpen(true)}
            title="Импорт из PK v2.7.6"
            className="hidden rounded-lg p-1.5 text-slate-600 transition hover:bg-slate-100 hover:text-indigo-600 sm:flex dark:text-slate-300 dark:hover:bg-slate-800"
          >
            <Upload className="h-4 w-4" />
          </button>
          <button
            onClick={() => setSettingsOpen(true)}
            title="Настройки"
            className="rounded-lg p-1.5 text-slate-600 transition hover:bg-slate-100 hover:text-indigo-600 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            <Settings className="h-4 w-4" />
          </button>
          <button
            onClick={() => void lock(true)}
            title="Заблокировать (Ctrl+L)"
            className="rounded-lg p-1.5 text-slate-600 transition hover:bg-red-50 hover:text-red-600 dark:text-slate-300 dark:hover:bg-red-500/10 dark:hover:text-red-400"
          >
            <Lock className="h-4 w-4" />
          </button>
        </div>
      </header>

      {/* Mobile full-width search row (only when list is visible) */}
      {!selectedEntry && (
        <div className="shrink-0 border-b border-slate-200 bg-white px-2.5 py-2 md:hidden dark:border-slate-800 dark:bg-slate-900">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Поиск по всем паролям..."
              className="w-full rounded-lg border border-slate-200 bg-slate-100/80 py-1.5 pl-8 pr-8 text-sm outline-none transition focus:border-indigo-500 focus:bg-white dark:border-slate-700 dark:bg-slate-800 dark:focus:bg-slate-950"
            />
            {searchQuery && (
              <button
                onClick={() => setSearchQuery("")}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>
      )}

      {/* Main Content */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Desktop Sidebar: Sections */}
        <aside className="hidden w-48 shrink-0 flex-col border-r border-slate-200 bg-slate-50/70 md:flex dark:border-slate-800 dark:bg-slate-900/40">
          <div className="space-y-0.5 p-2">
            <SidebarItem
              active={specialFilter === "all" && activeSectionId === null}
              icon={<Shield className="h-3.5 w-3.5" />}
              label="Все записи"
              count={activeEntriesAll.length}
              onClick={() => setSpecialFilter("all")}
            />
            <SidebarItem
              active={specialFilter === "favorites"}
              icon={<Star className="h-3.5 w-3.5 text-amber-500" />}
              label="Избранное"
              count={favoritesCount}
              onClick={() => setSpecialFilter("favorites")}
            />
            {weakCount > 0 && (
              <SidebarItem
                active={specialFilter === "weak"}
                icon={<AlertTriangle className="h-3.5 w-3.5 text-red-500" />}
                label="Слабые пароли"
                count={weakCount}
                onClick={() => setSpecialFilter("weak")}
              />
            )}
            {reusedCount > 0 && (
              <SidebarItem
                active={specialFilter === "reused"}
                icon={<Repeat className="h-3.5 w-3.5 text-orange-500" />}
                label="Повторяющиеся"
                count={reusedCount}
                onClick={() => setSpecialFilter("reused")}
              />
            )}
          </div>

          <div className="mt-1 flex items-center justify-between px-3 py-1">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
              Разделы
            </span>
            <button
              onClick={() => {
                setRenameSectionId(null);
                setSectionDraft("");
                setNewSectionModal(true);
              }}
              title="Новый раздел"
              className="rounded p-0.5 text-slate-400 hover:bg-slate-200 hover:text-indigo-600 dark:hover:bg-slate-800"
            >
              <FolderPlus className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="flex-1 space-y-0.5 overflow-y-auto px-2 pb-3">
            {sections.map((s) => {
              const count = activeEntriesAll.filter(
                (e) => e.sectionId === s.id
              ).length;
              const active = activeSectionId === s.id && !searchQuery;
              return (
                <div
                  key={s.id}
                  className={`group flex items-center justify-between rounded-lg px-2 py-1.5 text-[13px] transition ${
                    active
                      ? "bg-indigo-600 text-white shadow-sm"
                      : "text-slate-700 hover:bg-slate-200/70 dark:text-slate-300 dark:hover:bg-slate-800"
                  }`}
                >
                  <button
                    onClick={() => setActiveSection(s.id)}
                    className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                  >
                    <Folder
                      className={`h-3.5 w-3.5 shrink-0 ${
                        active ? "text-indigo-200" : "text-slate-400"
                      }`}
                    />
                    <span className="truncate font-medium">{s.name}</span>
                  </button>
                  <div className="ml-1 flex items-center gap-0.5">
                    <span
                      className={`text-[11px] group-hover:hidden ${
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
                      <Edit3 className="h-3 w-3" />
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
                        <Trash2 className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </aside>

        {/* Entry List Column */}
        <section
          className={`${
            selectedEntry ? "hidden md:flex" : "flex"
          } w-full flex-col border-r border-slate-200 bg-white md:w-68 md:shrink-0 dark:border-slate-800 dark:bg-slate-900/80`}
        >
          {/* Mobile section/filter dropdown */}
          <div className="relative border-b border-slate-200 px-2.5 py-1.5 md:hidden dark:border-slate-800">
            <button
              type="button"
              onClick={() => {
                setMobileSectionSearch("");
                setMobileMenuOpen((v) => !v);
              }}
              className="flex w-full items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-left text-xs font-semibold text-slate-700 transition active:scale-[0.99] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              <span className="flex min-w-0 items-center gap-2">
                {specialFilter === "favorites" ? (
                  <Star className="h-3.5 w-3.5 shrink-0 fill-amber-400 text-amber-400" />
                ) : specialFilter === "weak" ? (
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-red-500" />
                ) : specialFilter === "reused" ? (
                  <Repeat className="h-3.5 w-3.5 shrink-0 text-orange-500" />
                ) : activeSectionId ? (
                  <Folder className="h-3.5 w-3.5 shrink-0 text-indigo-500" />
                ) : (
                  <Shield className="h-3.5 w-3.5 shrink-0 text-indigo-500" />
                )}
                <span className="truncate">
                  {activeSectionId
                    ? sections.find((s) => s.id === activeSectionId)?.name ?? "Раздел"
                    : specialFilter === "favorites"
                    ? "Избранное"
                    : specialFilter === "weak"
                    ? "Слабые пароли"
                    : specialFilter === "reused"
                    ? "Повторяющиеся"
                    : "Все записи"}
                </span>
              </span>
              <span className="flex shrink-0 items-center gap-1.5 text-slate-400">
                <span className="rounded-md bg-slate-200/80 px-1.5 py-0.5 text-[10px] font-bold text-slate-600 dark:bg-slate-700 dark:text-slate-300">
                  {activeSectionId
                    ? activeEntriesAll.filter((e) => e.sectionId === activeSectionId).length
                    : specialFilter === "favorites"
                    ? favoritesCount
                    : specialFilter === "weak"
                    ? weakCount
                    : specialFilter === "reused"
                    ? reusedCount
                    : activeEntriesAll.length}
                </span>
                <ChevronDown
                  className={`h-4 w-4 transition-transform ${
                    mobileMenuOpen ? "rotate-180" : ""
                  }`}
                />
              </span>
            </button>

            {mobileMenuOpen && (
              <>
                <div
                  className="fixed inset-0 z-30"
                  onClick={() => setMobileMenuOpen(false)}
                />
                <div className="absolute left-2.5 right-2.5 top-[calc(100%-2px)] z-40 max-h-[60vh] overflow-y-auto rounded-2xl border border-slate-200 bg-white p-1.5 shadow-xl dark:border-slate-700 dark:bg-slate-900">
                  {sections.length > 6 && (
                    <div className="mb-1.5 px-1 pt-0.5">
                      <input
                        value={mobileSectionSearch}
                        onChange={(e) => setMobileSectionSearch(e.target.value)}
                        placeholder="Фильтр рубрик..."
                        className="w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs outline-none focus:border-indigo-500 dark:border-slate-700 dark:bg-slate-800"
                      />
                    </div>
                  )}

                  {!mobileSectionSearch.trim() && (
                    <div className="space-y-0.5 border-b border-slate-100 pb-1.5 mb-1.5 dark:border-slate-800">
                      <DropdownItem
                        active={specialFilter === "all" && activeSectionId === null}
                        icon={<Shield className="h-3.5 w-3.5 text-indigo-500" />}
                        label="Все записи"
                        count={activeEntriesAll.length}
                        onClick={() => {
                          setSpecialFilter("all");
                          setMobileMenuOpen(false);
                        }}
                      />
                      <DropdownItem
                        active={specialFilter === "favorites"}
                        icon={<Star className="h-3.5 w-3.5 text-amber-500" />}
                        label="Избранное"
                        count={favoritesCount}
                        onClick={() => {
                          setSpecialFilter("favorites");
                          setMobileMenuOpen(false);
                        }}
                      />
                      {weakCount > 0 && (
                        <DropdownItem
                          active={specialFilter === "weak"}
                          icon={<AlertTriangle className="h-3.5 w-3.5 text-red-500" />}
                          label="Слабые пароли"
                          count={weakCount}
                          onClick={() => {
                            setSpecialFilter("weak");
                            setMobileMenuOpen(false);
                          }}
                        />
                      )}
                      {reusedCount > 0 && (
                        <DropdownItem
                          active={specialFilter === "reused"}
                          icon={<Repeat className="h-3.5 w-3.5 text-orange-500" />}
                          label="Повторяющиеся"
                          count={reusedCount}
                          onClick={() => {
                            setSpecialFilter("reused");
                            setMobileMenuOpen(false);
                          }}
                        />
                      )}
                    </div>
                  )}

                  <div className="space-y-0.5">
                    {sections
                      .filter((s) =>
                        mobileSectionSearch.trim()
                          ? s.name
                              .toLowerCase()
                              .includes(mobileSectionSearch.trim().toLowerCase())
                          : true
                      )
                      .map((s) => {
                        const count = activeEntriesAll.filter(
                          (e) => e.sectionId === s.id
                        ).length;
                        return (
                          <DropdownItem
                            key={s.id}
                            active={activeSectionId === s.id}
                            icon={<Folder className="h-3.5 w-3.5 text-slate-400" />}
                            label={s.name}
                            count={count}
                            onClick={() => {
                              setActiveSection(s.id);
                              setMobileMenuOpen(false);
                            }}
                          />
                        );
                      })}
                  </div>
                </div>
              </>
            )}
          </div>

          <div className="flex items-center justify-between border-b border-slate-100 px-3 py-1.5 dark:border-slate-800/80">
            <span className="truncate text-[11px] font-semibold text-slate-500 dark:text-slate-400">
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
              className="flex items-center gap-1 rounded-lg bg-indigo-600 px-2.5 py-1 text-[11px] font-semibold text-white shadow-sm transition hover:bg-indigo-500"
            >
              <Plus className="h-3.5 w-3.5" />
              Добавить
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-1.5">
            {filteredEntries.length === 0 ? (
              <div className="flex h-full flex-col items-center justify-center p-6 text-center text-slate-400">
                <Shield className="mb-2 h-8 w-8 opacity-40" />
                <p className="text-sm font-medium">Записей пока нет</p>
                <p className="mt-1 text-xs">
                  Нажмите «Добавить» или импортируйте Outfile.xml
                </p>
              </div>
            ) : (
              <div className="space-y-0.5">
                {filteredEntries.map((entry) => {
                  const isSel = entry.id === selectedEntryId;
                  const isWeak =
                    entry.password && evaluatePassword(entry.password).score <= 1;
                  return (
                    <div
                      key={entry.id}
                      onClick={() => setSelectedEntry(entry.id)}
                      className={`group flex cursor-pointer items-center justify-between gap-2 rounded-xl border px-2.5 py-1.5 transition ${
                        isSel
                          ? "border-indigo-500/40 bg-indigo-50/80 dark:border-indigo-500/40 dark:bg-indigo-500/15"
                          : "border-transparent hover:bg-slate-100/80 dark:hover:bg-slate-800/60"
                      }`}
                    >
                      <div className="min-w-0 flex-1 leading-tight">
                        <div className="flex items-center gap-1">
                          <span className="truncate text-[13px] font-semibold">
                            {entry.title || "Без названия"}
                          </span>
                          {entry.favorite && (
                            <Star className="h-3 w-3 shrink-0 fill-amber-400 text-amber-400" />
                          )}
                          {isWeak && (
                            <AlertTriangle
                              className="h-3 w-3 shrink-0 text-red-500"
                              aria-label="Слабый пароль"
                            />
                          )}
                        </div>
                        <div className="truncate text-[11px] text-slate-500 dark:text-slate-400">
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
                        className="shrink-0 rounded-lg p-1.5 text-slate-400 transition hover:bg-white hover:text-indigo-600 dark:hover:bg-slate-700"
                      >
                        {copiedField === `list-${entry.id}` ? (
                          <Check className="h-3.5 w-3.5 text-emerald-500" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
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
            <div className="mx-auto w-full max-w-2xl p-2.5 sm:p-4">
              <div className="mb-2 flex items-center justify-between gap-2">
                <button
                  onClick={() => setSelectedEntry(null)}
                  className="flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold md:hidden dark:border-slate-700 dark:bg-slate-800"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  Назад
                </button>
                <div className="hidden md:block">
                  <select
                    value={draft.sectionId}
                    onChange={(e) => void moveEntry(draft.id, e.target.value)}
                    className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-600 outline-none focus:border-indigo-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300"
                  >
                    {sections.map((s) => (
                      <option key={s.id} value={s.id}>
                        Раздел: {s.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex items-center gap-1">
                  <button
                    onClick={() =>
                      void commitDraft({ ...draft, favorite: !draft.favorite })
                    }
                    title="В избранное"
                    className="rounded-lg border border-slate-200 bg-white p-1.5 transition hover:bg-amber-50 dark:border-slate-800 dark:bg-slate-900"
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
                    className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-400 transition hover:border-red-200 hover:bg-red-50 hover:text-red-600 dark:border-slate-800 dark:bg-slate-900 dark:hover:bg-red-500/10"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>

              <div className="space-y-2.5 rounded-2xl border border-slate-200 bg-white p-3 shadow-sm sm:p-4 dark:border-slate-800 dark:bg-slate-900">
                <FieldRow
                  label="Аккаунт / Название"
                  value={draft.title}
                  onChange={(v) => void commitDraft({ ...draft, title: v })}
                  onCopy={() => void quickCopy("title", draft.title, "Название")}
                  copied={copiedField === "title"}
                  placeholder="Яндекс, Форум, Госуслуги"
                />

                <FieldRow
                  label="Логин"
                  value={draft.login}
                  onChange={(v) => void commitDraft({ ...draft, login: v })}
                  onCopy={() => void quickCopy("login", draft.login, "Логин")}
                  copied={copiedField === "login"}
                  placeholder="Имя пользователя"
                />

                {/* Password field + safe change mode + inline history */}
                <div>
                  <div className="mb-0.5 flex items-center justify-between gap-2">
                    <label className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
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
                  <div className="flex items-center gap-1.5">
                    <div className="relative min-w-0 flex-1">
                      <input
                        type={showPw ? "text" : "password"}
                        value={draft.password}
                        onChange={(e) =>
                          void commitDraft({ ...draft, password: e.target.value })
                        }
                        placeholder="Введите или сгенерируйте"
                        className="w-full min-w-0 rounded-lg border border-slate-200 bg-slate-50/70 py-1.5 pl-3 pr-9 font-mono text-sm outline-none transition focus:border-indigo-500 focus:bg-white focus:ring-2 focus:ring-indigo-500/20 dark:border-slate-700 dark:bg-slate-950"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPw((v) => !v)}
                        className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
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
                        setGenTarget("field");
                        setGenOpen(true);
                      }}
                      title="Сгенерировать и подставить"
                      className="shrink-0 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 text-slate-600 transition hover:border-indigo-400 hover:text-indigo-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                    >
                      <Wand2 className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void quickCopy("password", draft.password, "Пароль", true)
                      }
                      title="Скопировать пароль"
                      className="shrink-0 rounded-lg bg-indigo-600 px-2.5 py-2 text-white transition hover:bg-indigo-500"
                    >
                      {copiedField === "password" ? (
                        <Check className="h-4 w-4" />
                      ) : (
                        <Copy className="h-4 w-4" />
                      )}
                    </button>
                  </div>

                  {/* Compact action pills: Safe password rotation & History */}
                  <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                    {!hasPendingChange && (
                      <button
                        type="button"
                        onClick={() => setPendingNewPassword(draft.id, "")}
                        className="inline-flex items-center gap-1 rounded-md border border-indigo-200 bg-indigo-50/70 px-2 py-0.5 text-[11px] font-medium text-indigo-700 transition hover:bg-indigo-100 dark:border-indigo-500/30 dark:bg-indigo-500/10 dark:text-indigo-300"
                      >
                        <RefreshCw className="h-3 w-3" />
                        Сменить пароль
                      </button>
                    )}
                    {draft.history.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setShowHistory((v) => !v)}
                        className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-slate-600 transition hover:text-indigo-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                      >
                        <History className="h-3 w-3" />
                        История ({draft.history.length})
                      </button>
                    )}
                  </div>

                  {/* Safe Password Change Panel: Old + New side by side until applied */}
                  {hasPendingChange && (
                    <div className="mt-2 space-y-2 rounded-xl border border-indigo-300/70 bg-indigo-50/50 p-2.5 dark:border-indigo-500/35 dark:bg-indigo-950/30">
                      <div className="text-[11px] font-semibold text-indigo-700 dark:text-indigo-300">
                        Смена пароля — старый сохранится в истории только после нажатия «Применить»
                      </div>

                      <div className="flex items-center justify-between gap-1.5 rounded-lg border border-slate-200 bg-white/80 px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900/70">
                        <span className="shrink-0 text-[11px] text-slate-500">
                          Старый:
                        </span>
                        <span className="min-w-0 flex-1 truncate font-mono text-slate-700 dark:text-slate-200">
                          {showPw ? draft.password || "—" : "••••••••"}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            void quickCopy("old-pw", draft.password, "Старый пароль", true)
                          }
                          title="Скопировать старый пароль"
                          className="shrink-0 rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-medium hover:border-indigo-400 dark:border-slate-700 dark:bg-slate-800"
                        >
                          {copiedField === "old-pw" ? "Скоп." : "Коп."}
                        </button>
                      </div>

                      <div>
                        <div className="mb-0.5 flex items-center justify-between">
                          <span className="text-[11px] text-slate-500 dark:text-slate-400">
                            Новый пароль:
                          </span>
                          {pendingStrength && pendingPw && (
                            <span
                              className={`text-[10px] font-semibold ${
                                pendingStrength.score <= 1
                                  ? "text-red-500"
                                  : pendingStrength.score === 2
                                  ? "text-amber-500"
                                  : pendingStrength.score === 3
                                  ? "text-blue-500"
                                  : "text-emerald-500"
                              }`}
                            >
                              {pendingStrength.label} • {pendingStrength.bits} бит
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5">
                          <input
                            type="text"
                            value={pendingPw}
                            onChange={(e) =>
                              setPendingNewPassword(draft.id, e.target.value)
                            }
                            placeholder="Сгенерируйте или введите новый"
                            className="min-w-0 flex-1 rounded-lg border border-indigo-300 bg-white px-2.5 py-1.5 font-mono text-xs outline-none focus:border-indigo-500 dark:border-indigo-500/40 dark:bg-slate-950"
                          />
                          <button
                            type="button"
                            onClick={() => {
                              setGenTarget("pending");
                              setGenOpen(true);
                            }}
                            title="Сгенерировать новый"
                            className="shrink-0 rounded-lg border border-indigo-200 bg-white px-2 py-1.5 text-indigo-600 hover:bg-indigo-50 dark:border-indigo-500/40 dark:bg-slate-900 dark:text-indigo-300"
                          >
                            <Wand2 className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={!pendingPw}
                            onClick={() =>
                              void quickCopy("new-pw", pendingPw, "Новый пароль", true)
                            }
                            title="Скопировать новый пароль"
                            className="shrink-0 rounded-lg border border-indigo-200 bg-white px-2 py-1.5 text-slate-700 disabled:opacity-40 dark:border-indigo-500/40 dark:bg-slate-900 dark:text-slate-200"
                          >
                            {copiedField === "new-pw" ? (
                              <Check className="h-3.5 w-3.5 text-emerald-500" />
                            ) : (
                              <Copy className="h-3.5 w-3.5" />
                            )}
                          </button>
                        </div>
                      </div>

                      <div className="flex gap-1.5 pt-0.5">
                        <button
                          type="button"
                          onClick={() => setPendingNewPassword(draft.id, null)}
                          className="flex-1 rounded-lg border border-slate-300 bg-white py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                        >
                          Отмена
                        </button>
                        <button
                          type="button"
                          disabled={!pendingPw}
                          onClick={() =>
                            void applyPasswordChange(draft.id, pendingPw)
                          }
                          className="flex-1 rounded-lg bg-emerald-600 py-1.5 text-xs font-semibold text-white transition hover:bg-emerald-500 disabled:opacity-40"
                        >
                          Применить новый
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Inline Password History */}
                  {showHistory && draft.history.length > 0 && (
                    <div className="mt-2 space-y-1 rounded-xl border border-slate-200 bg-slate-50/70 p-2 dark:border-slate-800 dark:bg-slate-950/60">
                      {draft.history.map((h, i) => (
                        <div
                          key={`${h.changedAt}-${i}`}
                          className="flex items-center justify-between gap-2 rounded-lg bg-white px-2.5 py-1 text-xs dark:bg-slate-900"
                        >
                          <span className="min-w-0 flex-1 truncate font-mono text-slate-600 dark:text-slate-300">
                            {showPw ? h.password : "••••••••"}
                          </span>
                          <span className="shrink-0 text-[10px] text-slate-400">
                            {new Date(h.changedAt).toLocaleDateString("ru-RU")}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              void quickCopy(
                                `hist-${i}`,
                                h.password,
                                "Старый пароль",
                                true
                              )
                            }
                            title="Копировать"
                            className="shrink-0 rounded p-1 text-indigo-600 hover:bg-indigo-50 dark:text-indigo-400 dark:hover:bg-indigo-500/10"
                          >
                            {copiedField === `hist-${i}` ? (
                              <Check className="h-3.5 w-3.5 text-emerald-500" />
                            ) : (
                              <Copy className="h-3.5 w-3.5" />
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              if (
                                confirm(
                                  "Вернуть этот пароль как текущий? Нынешний переместится в историю."
                                )
                              ) {
                                void restorePasswordFromHistory(draft.id, h.password);
                              }
                            }}
                            title="Восстановить как текущий"
                            className="shrink-0 rounded p-1 text-slate-500 hover:bg-slate-100 hover:text-indigo-600 dark:hover:bg-slate-800"
                          >
                            <RotateCcw className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Web / Site (with min-w-0 fix so Copy button never clips on mobile!) */}
                <div>
                  <label className="mb-0.5 block text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    Web / Сайт
                  </label>
                  <div className="flex items-center gap-1.5">
                    <input
                      value={draft.url}
                      onChange={(e) =>
                        void commitDraft({ ...draft, url: e.target.value })
                      }
                      placeholder="https://example.com"
                      className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-1.5 text-sm outline-none transition focus:border-indigo-500 focus:bg-white focus:ring-2 focus:ring-indigo-500/20 dark:border-slate-700 dark:bg-slate-950"
                    />
                    {draft.url && (
                      <button
                        type="button"
                        onClick={() =>
                          void openExternalUrl(draft.url).catch((e) =>
                            toast(String(e), "error")
                          )
                        }
                        title="Открыть в браузере"
                        className="shrink-0 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 text-slate-600 hover:border-indigo-400 hover:text-indigo-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                      >
                        <ExternalLink className="h-4 w-4" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void quickCopy("url", draft.url, "Адрес сайта")}
                      title="Скопировать"
                      className="shrink-0 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 text-slate-600 hover:border-indigo-400 hover:text-indigo-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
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
                  <label className="mb-0.5 block text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    Комментарий
                  </label>
                  <textarea
                    rows={3}
                    value={draft.notes}
                    onChange={(e) =>
                      void commitDraft({ ...draft, notes: e.target.value })
                    }
                    placeholder="Дополнительные заметки..."
                    className="w-full resize-y rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-1.5 text-sm outline-none transition focus:border-indigo-500 focus:bg-white focus:ring-2 focus:ring-indigo-500/20 dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>

                {/* Mobile section switcher */}
                <div className="md:hidden">
                  <label className="mb-0.5 block text-[11px] font-medium text-slate-500">
                    Раздел
                  </label>
                  <select
                    value={draft.sectionId}
                    onChange={(e) => void moveEntry(draft.id, e.target.value)}
                    className="w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                  >
                    {sections.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="text-right text-[10px] text-slate-400">
                  Обновлено: {new Date(draft.updatedAt).toLocaleString("ru-RU")}
                </div>
              </div>
            </div>
          ) : (
            <div className="flex h-full flex-col items-center justify-center p-8 text-center text-slate-400">
              <div className="mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-slate-200/60 dark:bg-slate-800/60">
                <Shield className="h-7 w-7" />
              </div>
              <p className="text-sm font-semibold text-slate-600 dark:text-slate-300">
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
            className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-4 shadow-2xl dark:border-slate-800 dark:bg-slate-900"
          >
            <h3 className="mb-2.5 text-sm font-bold">
              {renameSectionId ? "Переименовать раздел" : "Новый раздел"}
            </h3>
            <input
              autoFocus
              required
              value={sectionDraft}
              onChange={(e) => setSectionDraft(e.target.value)}
              placeholder="Например: Банки, Форумы, Почта"
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-indigo-500 dark:border-slate-700 dark:bg-slate-950"
            />
            <div className="mt-3 flex gap-2">
              <button
                type="button"
                onClick={() => setNewSectionModal(false)}
                className="flex-1 rounded-lg border border-slate-300 py-1.5 text-xs font-medium dark:border-slate-700"
              >
                Отмена
              </button>
              <button
                type="submit"
                className="flex-1 rounded-lg bg-indigo-600 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500"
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
        applyLabel={genTarget === "pending" ? "В «Новый пароль»" : "Подставить"}
        onApply={
          genTarget === "pending" && draft
            ? (pw) => setPendingNewPassword(draft.id, pw)
            : genTarget === "field" && draft
            ? (pw) => void commitDraft({ ...draft, password: pw })
            : undefined
        }
      />
      <ImportModal open={importOpen} onClose={() => setImportOpen(false)} />
      <SettingsModal open={settingsOpen} onClose={() => setSettingsOpen(false)} />
      <CleanupModal open={cleanupOpen} onClose={() => setCleanupOpen(false)} />
      <ToastStack toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}

function DropdownItem({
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
      type="button"
      onClick={onClick}
      className={`flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-xs transition ${
        active
          ? "bg-indigo-50 font-semibold text-indigo-700 dark:bg-indigo-500/20 dark:text-indigo-300"
          : "text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"
      }`}
    >
      <span className="flex min-w-0 items-center gap-2">
        <span className="shrink-0">{icon}</span>
        <span className="truncate">{label}</span>
      </span>
      <span className="flex shrink-0 items-center gap-1.5">
        <span className="text-[11px] text-slate-400">{count}</span>
        {active && <Check className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-400" />}
      </span>
    </button>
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
      className={`flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-[13px] transition ${
        active
          ? "bg-indigo-600 font-semibold text-white shadow-sm"
          : "text-slate-700 hover:bg-slate-200/70 dark:text-slate-300 dark:hover:bg-slate-800"
      }`}
    >
      <span className="flex items-center gap-1.5 truncate">
        {icon}
        <span className="truncate">{label}</span>
      </span>
      <span
        className={`text-[11px] ${active ? "text-indigo-100" : "text-slate-400"}`}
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
      <label className="mb-0.5 block text-[11px] font-medium text-slate-500 dark:text-slate-400">
        {label}
      </label>
      <div className="flex items-center gap-1.5">
        <input
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-1.5 text-sm outline-none transition focus:border-indigo-500 focus:bg-white focus:ring-2 focus:ring-indigo-500/20 dark:border-slate-700 dark:bg-slate-950"
        />
        <button
          type="button"
          onClick={onCopy}
          title="Скопировать"
          className="shrink-0 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 text-slate-600 transition hover:border-indigo-400 hover:text-indigo-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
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
          className={`pointer-events-auto rounded-xl px-3.5 py-2 text-xs font-semibold shadow-lg backdrop-blur-md transition ${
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
