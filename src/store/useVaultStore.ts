import { create } from "zustand";
import { api, clearClipboard, copySecret } from "../utils/api";
import type {
  AppSettingsPublic,
  Entry,
  Section,
  SpecialFilter,
  Vault,
} from "../types/vault";

export type SyncStateKind = "idle" | "syncing" | "ok" | "error" | "offline" | "disabled";

interface ToastMessage {
  id: number;
  text: string;
  kind: "info" | "success" | "error";
}

interface VaultStore {
  initialized: boolean;
  vaultExists: boolean;
  unlocked: boolean;
  hasBiometricSecret: boolean;
  vaultPath: string;
  settings: AppSettingsPublic | null;
  vault: Vault | null;
  activeSectionId: string | null;
  specialFilter: SpecialFilter;
  selectedEntryId: string | null;
  searchQuery: string;
  pendingNewPasswords: Record<string, string>;
  syncState: SyncStateKind;
  syncMessage: string;
  toasts: ToastMessage[];
  appVersion: string;

  init: () => Promise<void>;
  setUnlockedVault: (vault: Vault) => Promise<void>;
  lock: () => Promise<void>;
  refreshStatus: () => Promise<void>;
  setSettings: (s: AppSettingsPublic) => void;
  setActiveSection: (id: string | null) => void;
  setSpecialFilter: (f: SpecialFilter) => void;
  setSelectedEntry: (id: string | null) => void;
  setSearchQuery: (q: string) => void;
  setPendingNewPassword: (entryId: string, pw: string | null) => void;
  applyPasswordChange: (entryId: string, newPassword: string) => Promise<void>;
  restorePasswordFromHistory: (entryId: string, oldPassword: string) => Promise<void>;
  toast: (text: string, kind?: "info" | "success" | "error") => void;
  dismissToast: (id: number) => void;
  copyWithTimer: (text: string, label: string, isSecret?: boolean) => Promise<void>;

  persistVault: (next: Vault) => Promise<void>;
  syncNow: (silent?: boolean, forcePush?: boolean) => Promise<void>;

  addSection: (name: string) => Promise<Section | null>;
  renameSection: (id: string, name: string) => Promise<void>;
  deleteSection: (id: string) => Promise<void>;

  addEntry: (sectionId?: string) => Promise<Entry | null>;
  updateEntry: (entry: Entry, recordHistory?: boolean) => Promise<void>;
  deleteEntry: (id: string) => Promise<void>;
  moveEntry: (id: string, targetSectionId: string) => Promise<void>;
}

let saveTimer: ReturnType<typeof setTimeout> | null = null;
let clipboardTimer: ReturnType<typeof setTimeout> | null = null;
let toastSeq = 1;

function newId(): string {
  return crypto.randomUUID();
}

export const useVaultStore = create<VaultStore>((set, get) => ({
  initialized: false,
  vaultExists: false,
  unlocked: false,
  hasBiometricSecret: false,
  vaultPath: "",
  settings: null,
  vault: null,
  activeSectionId: null,
  specialFilter: "all",
  selectedEntryId: null,
  searchQuery: "",
  pendingNewPasswords: {},
  syncState: "disabled",
  syncMessage: "",
  toasts: [],
  appVersion: "0.1.0",

  init: async () => {
    try {
      const [status, version] = await Promise.all([
        api.getStatus(),
        api.getAppVersion().catch(() => "0.1.0"),
      ]);
      set({
        initialized: true,
        vaultExists: status.exists,
        unlocked: status.unlocked,
        hasBiometricSecret: status.hasBiometricSecret,
        vaultPath: status.vaultPath,
        settings: status.settings,
        syncState: status.settings.sync.mode === "none" ? "disabled" : "idle",
        appVersion: version,
      });
    } catch (e) {
      set({ initialized: true });
      get().toast(`Ошибка запуска: ${String(e)}`, "error");
    }
  },

  refreshStatus: async () => {
    try {
      const status = await api.getStatus();
      set({
        vaultExists: status.exists,
        hasBiometricSecret: status.hasBiometricSecret,
        vaultPath: status.vaultPath,
        settings: status.settings,
        syncState: status.settings.sync.mode === "none" ? "disabled" : get().syncState,
      });
    } catch {
      // ignore
    }
  },

  setUnlockedVault: async (vault) => {
    const firstSection = vault.sections.find((s) => !s.deletedAt)?.id ?? null;
    set({
      unlocked: true,
      vaultExists: true,
      vault,
      activeSectionId: firstSection,
      specialFilter: "all",
      selectedEntryId: null,
      searchQuery: "",
    });
    await get().refreshStatus();
    if (get().settings?.sync.mode !== "none") {
      void get().syncNow(true);
    }
  },

  lock: async () => {
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    await api.lockVault().catch(() => {});
    set({
      unlocked: false,
      vault: null,
      selectedEntryId: null,
      searchQuery: "",
      pendingNewPasswords: {},
    });
    await get().refreshStatus();
  },

  setSettings: (s) =>
    set({
      settings: s,
      syncState: s.sync.mode === "none" ? "disabled" : get().syncState,
    }),

  setActiveSection: (id) =>
    set({ activeSectionId: id, specialFilter: "all", selectedEntryId: null }),

  setSpecialFilter: (f) =>
    set({ specialFilter: f, activeSectionId: null, selectedEntryId: null }),

  setSelectedEntry: (id) => set({ selectedEntryId: id }),
  setSearchQuery: (q) => set({ searchQuery: q }),

  setPendingNewPassword: (entryId, pw) =>
    set((s) => {
      const next = { ...s.pendingNewPasswords };
      if (pw === null) {
        delete next[entryId];
      } else {
        next[entryId] = pw;
      }
      return { pendingNewPasswords: next };
    }),

  applyPasswordChange: async (entryId, newPassword) => {
    const v = get().vault;
    if (!v) return;
    const old = v.entries.find((e) => e.id === entryId);
    if (!old) return;
    const now = Date.now();
    let history = old.history ?? [];
    if (old.password && old.password !== newPassword) {
      history = [
        { password: old.password, changedAt: old.updatedAt || now },
        ...history.filter((h) => h.password !== old.password),
      ].slice(0, 20);
    }
    const updated: Entry = {
      ...old,
      password: newPassword,
      history,
      updatedAt: now,
    };
    const nextPending = { ...get().pendingNewPasswords };
    delete nextPending[entryId];
    set({ pendingNewPasswords: nextPending });
    await get().persistVault({
      ...v,
      updatedAt: now,
      entries: v.entries.map((e) => (e.id === entryId ? updated : e)),
    });
    get().toast("Новый пароль применён, старый сохранён в историю", "success");
  },

  restorePasswordFromHistory: async (entryId, oldPassword) => {
    await get().applyPasswordChange(entryId, oldPassword);
  },

  toast: (text, kind = "info") => {
    const id = toastSeq++;
    set((s) => ({ toasts: [...s.toasts.slice(-3), { id, text, kind }] }));
    setTimeout(() => get().dismissToast(id), 3200);
  },

  dismissToast: (id) =>
    set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),

  copyWithTimer: async (text, label, isSecret = false) => {
    if (!text) return;
    await copySecret(text);
    const sec = get().settings?.clipboardClearSeconds ?? 20;
    if (isSecret && sec > 0) {
      if (clipboardTimer) clearTimeout(clipboardTimer);
      clipboardTimer = setTimeout(() => {
        void clearClipboard();
      }, sec * 1000);
      get().toast(`${label} скопирован (очистится через ${sec} с)`, "success");
    } else {
      get().toast(`${label} скопирован`, "success");
    }
  },

  persistVault: async (next) => {
    set({ vault: next });
    try {
      const saved = await api.saveVault(next);
      set({ vault: saved });
      if (get().settings?.sync.mode !== "none") {
        if (saveTimer) clearTimeout(saveTimer);
        saveTimer = setTimeout(() => {
          void get().syncNow(true, false);
        }, 1800);
      }
    } catch (e) {
      get().toast(`Ошибка сохранения: ${String(e)}`, "error");
    }
  },

  syncNow: async (silent = false, forcePush = false) => {
    const st = get();
    if (!st.unlocked || !st.settings || st.settings.sync.mode === "none") {
      set({ syncState: "disabled", syncMessage: "Облако не подключено" });
      return;
    }
    if (st.syncState === "syncing") return;
    set({ syncState: "syncing", syncMessage: "Синхронизация…" });
    try {
      const res = await api.syncNow(forcePush);
      if (res.vault) {
        const curSec = get().activeSectionId;
        const secStillExists = res.vault.sections.some(
          (s) => s.id === curSec && !s.deletedAt
        );
        set({
          vault: res.vault,
          activeSectionId: secStillExists
            ? curSec
            : res.vault.sections.find((s) => !s.deletedAt)?.id ?? null,
        });
      }
      set({
        syncState: "ok",
        syncMessage: res.message,
        settings: get().settings
          ? { ...get().settings!, lastSyncAt: res.syncedAt }
          : null,
      });
      if (!silent || res.merged || res.downloaded) {
        get().toast(res.message, "success");
      }
    } catch (e) {
      const msg = String(e);
      set({
        syncState: msg.toLowerCase().includes("сетев") ? "offline" : "error",
        syncMessage: msg,
      });
      if (!silent) {
        get().toast(msg, "error");
      }
    }
  },

  addSection: async (name) => {
    const v = get().vault;
    if (!v) return null;
    const trimmed = name.trim();
    if (!trimmed) return null;
    const now = Date.now();
    const active = v.sections.filter((s) => !s.deletedAt);
    const sec: Section = {
      id: newId(),
      name: trimmed,
      sortOrder: active.length,
      updatedAt: now,
      deletedAt: null,
    };
    const next: Vault = { ...v, updatedAt: now, sections: [...v.sections, sec] };
    await get().persistVault(next);
    set({ activeSectionId: sec.id, specialFilter: "all", selectedEntryId: null });
    return sec;
  },

  renameSection: async (id, name) => {
    const v = get().vault;
    if (!v || !name.trim()) return;
    const now = Date.now();
    const next: Vault = {
      ...v,
      updatedAt: now,
      sections: v.sections.map((s) =>
        s.id === id ? { ...s, name: name.trim(), updatedAt: now } : s
      ),
    };
    await get().persistVault(next);
  },

  deleteSection: async (id) => {
    const v = get().vault;
    if (!v) return;
    const now = Date.now();
    const next: Vault = {
      ...v,
      updatedAt: now,
      sections: v.sections.map((s) =>
        s.id === id ? { ...s, deletedAt: now, updatedAt: now } : s
      ),
      entries: v.entries.map((e) =>
        e.sectionId === id && !e.deletedAt
          ? { ...e, deletedAt: now, updatedAt: now }
          : e
      ),
    };
    await get().persistVault(next);
    const fallback = next.sections.find((s) => !s.deletedAt)?.id ?? null;
    set({ activeSectionId: fallback, selectedEntryId: null });
  },

  addEntry: async (sectionId) => {
    const v = get().vault;
    if (!v) return null;
    const targetSec =
      sectionId ??
      get().activeSectionId ??
      v.sections.find((s) => !s.deletedAt)?.id;
    if (!targetSec) return null;

    const now = Date.now();
    const entry: Entry = {
      id: newId(),
      sectionId: targetSec,
      title: "Новый аккаунт",
      login: "",
      password: "",
      url: "",
      email: "",
      notes: "",
      favorite: get().specialFilter === "favorites",
      tags: [],
      sortOrder: v.entries.filter((e) => e.sectionId === targetSec && !e.deletedAt).length,
      history: [],
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    };
    const next: Vault = { ...v, updatedAt: now, entries: [entry, ...v.entries] };
    await get().persistVault(next);
    set({ selectedEntryId: entry.id });
    return entry;
  },

  updateEntry: async (entry, recordHistory = false) => {
    const v = get().vault;
    if (!v) return;
    const now = Date.now();
    const old = v.entries.find((e) => e.id === entry.id);
    let history = entry.history ?? [];
    if (recordHistory && old && old.password && old.password !== entry.password) {
      history = [
        { password: old.password, changedAt: old.updatedAt },
        ...history.filter((h) => h.password !== old.password),
      ].slice(0, 20);
    }
    const updated: Entry = { ...entry, history, updatedAt: now };
    const next: Vault = {
      ...v,
      updatedAt: now,
      entries: v.entries.map((e) => (e.id === entry.id ? updated : e)),
    };
    await get().persistVault(next);
  },

  deleteEntry: async (id) => {
    const v = get().vault;
    if (!v) return;
    const now = Date.now();
    const next: Vault = {
      ...v,
      updatedAt: now,
      entries: v.entries.map((e) =>
        e.id === id ? { ...e, deletedAt: now, updatedAt: now } : e
      ),
    };
    await get().persistVault(next);
    if (get().selectedEntryId === id) {
      set({ selectedEntryId: null });
    }
  },

  moveEntry: async (id, targetSectionId) => {
    const v = get().vault;
    if (!v) return;
    const now = Date.now();
    const next: Vault = {
      ...v,
      updatedAt: now,
      entries: v.entries.map((e) =>
        e.id === id ? { ...e, sectionId: targetSectionId, updatedAt: now } : e
      ),
    };
    await get().persistVault(next);
  },
}));
