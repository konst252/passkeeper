import { useMemo, useState } from "react";
import {
  X,
  Globe,
  Copy,
  FileWarning,
  Loader2,
  ExternalLink,
  Archive,
  Trash2,
  Download,
  CheckCircle2,
  AlertTriangle,
  ShieldAlert,
  Play,
} from "lucide-react";
import { api, openExternalUrl, pickHtmlSavePath } from "../utils/api";
import { useVaultStore } from "../store/useVaultStore";
import type { Entry, UrlCheckResult } from "../types/vault";

interface Props {
  open: boolean;
  onClose: () => void;
}

type Tab = "urls" | "duplicates" | "empty";
type UrlFilter = "issues" | "restricted" | "ok" | "all";

function extractDomain(rawUrl: string): string {
  const t = rawUrl.trim().toLowerCase();
  if (!t) return "";
  try {
    const full = /^https?:\/\//i.test(t) ? t : `https://${t}`;
    const u = new URL(full);
    return u.hostname.replace(/^www\./, "");
  } catch {
    return t.replace(/^https?:\/\/(www\.)?/, "").split("/")[0];
  }
}

export function CleanupModal({ open, onClose }: Props) {
  const { vault, bulkArchiveEntries, bulkDeleteEntries, toast } =
    useVaultStore();

  const [tab, setTab] = useState<Tab>("urls");
  const [urlFilter, setUrlFilter] = useState<UrlFilter>("issues");
  const [checking, setChecking] = useState(false);
  const [results, setResults] = useState<Record<string, UrlCheckResult>>({});
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);

  const sections = useMemo(
    () => (vault?.sections ?? []).filter((s) => !s.deletedAt),
    [vault]
  );
  const sectionName = (id: string) =>
    sections.find((s) => s.id === id)?.name ?? "—";

  const activeEntries = useMemo(
    () => (vault?.entries ?? []).filter((e) => !e.deletedAt),
    [vault]
  );

  const entriesWithUrl = useMemo(
    () => activeEntries.filter((e) => e.url.trim().length > 0),
    [activeEntries]
  );

  const checkedList = useMemo(() => {
    const list: { entry: Entry; res: UrlCheckResult }[] = [];
    for (const e of entriesWithUrl) {
      const r = results[e.id];
      if (r) list.push({ entry: e, res: r });
    }
    const rank = (s: UrlCheckResult["status"]) =>
      s === "dead" || s === "invalid"
        ? 0
        : s === "not_found"
        ? 1
        : s === "server_error"
        ? 2
        : s === "restricted"
        ? 3
        : 4;
    return list.sort((a, b) => rank(a.res.status) - rank(b.res.status));
  }, [entriesWithUrl, results]);

  const urlStats = useMemo(() => {
    let issues = 0;
    let restricted = 0;
    let ok = 0;
    for (const { res } of checkedList) {
      if (
        res.status === "dead" ||
        res.status === "invalid" ||
        res.status === "not_found" ||
        res.status === "server_error"
      ) {
        issues++;
      } else if (res.status === "restricted") {
        restricted++;
      } else {
        ok++;
      }
    }
    return { issues, restricted, ok };
  }, [checkedList]);

  const filteredUrlItems = useMemo(() => {
    return checkedList.filter(({ res }) => {
      if (urlFilter === "all") return true;
      if (urlFilter === "issues") {
        return (
          res.status === "dead" ||
          res.status === "invalid" ||
          res.status === "not_found" ||
          res.status === "server_error"
        );
      }
      if (urlFilter === "restricted") return res.status === "restricted";
      return res.status === "ok";
    });
  }, [checkedList, urlFilter]);

  const duplicateGroups = useMemo(() => {
    const map = new Map<string, Entry[]>();
    for (const e of activeEntries) {
      const dom = extractDomain(e.url);
      const idPart = (e.login || e.email).trim().toLowerCase();
      const titlePart = e.title.trim().toLowerCase();
      const key = dom
        ? `d:${dom}|${idPart}`
        : titlePart
        ? `t:${titlePart}|${idPart}`
        : "";
      if (!key) continue;
      const arr = map.get(key) ?? [];
      arr.push(e);
      map.set(key, arr);
    }
    return Array.from(map.entries())
      .filter(([, arr]) => arr.length > 1)
      .map(([key, items]) => ({
        key,
        label: key.startsWith("d:")
          ? key.slice(2).split("|")[0]
          : items[0].title || "Без названия",
        items: items.sort((a, b) => b.updatedAt - a.updatedAt),
      }));
  }, [activeEntries]);

  const emptyEntries = useMemo(
    () =>
      activeEntries.filter(
        (e) =>
          !e.password.trim() ||
          (!e.login.trim() && !e.email.trim() && !e.url.trim())
      ),
    [activeEntries]
  );

  if (!open) return null;

  const toggleId = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const selectAllVisible = () => {
    let ids: string[] = [];
    if (tab === "urls") {
      ids = filteredUrlItems.map((x) => x.entry.id);
    } else if (tab === "duplicates") {
      // By default select older duplicates, keep the newest entry in each group
      ids = duplicateGroups.flatMap((g) => g.items.slice(1).map((e) => e.id));
    } else {
      ids = emptyEntries.map((e) => e.id);
    }
    setSelectedIds(new Set(ids));
  };

  const clearSelection = () => setSelectedIds(new Set());

  const handleCheckUrls = async () => {
    if (entriesWithUrl.length === 0) {
      toast("Нет записей с заполненным адресом сайта", "info");
      return;
    }
    setChecking(true);
    setSelectedIds(new Set());
    try {
      const list = await api.checkUrlsStatus(
        entriesWithUrl.map((e) => ({ id: e.id, url: e.url }))
      );
      const map: Record<string, UrlCheckResult> = {};
      for (const r of list) map[r.id] = r;
      setResults(map);
      setUrlFilter("issues");
      const deadCount = list.filter(
        (r) =>
          r.status === "dead" ||
          r.status === "invalid" ||
          r.status === "not_found" ||
          r.status === "server_error"
      ).length;
      toast(
        `Проверено сайтов: ${list.length}. Проблемных: ${deadCount}`,
        deadCount > 0 ? "info" : "success"
      );
    } catch (e) {
      toast(`Ошибка проверки: ${String(e)}`, "error");
    } finally {
      setChecking(false);
    }
  };

  const handleBackupFirst = async () => {
    const target = await pickHtmlSavePath();
    if (!target) return;
    try {
      await api.exportHtmlBackup(target);
      toast("Экстренная копия сохранена", "success");
    } catch (e) {
      toast(String(e), "error");
    }
  };

  const handleArchiveSelected = async () => {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;
    setBusy(true);
    try {
      await bulkArchiveEntries(ids);
      setSelectedIds(new Set());
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteSelected = async () => {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;
    if (
      !confirm(
        `Удалить выбранные записи (${ids.length})? Перед удалением рекомендуется сделать резервную копию.`
      )
    ) {
      return;
    }
    setBusy(true);
    try {
      await bulkDeleteEntries(ids);
      setSelectedIds(new Set());
    } finally {
      setBusy(false);
    }
  };

  const renderStatusBadge = (res: UrlCheckResult) => {
    if (res.status === "ok") {
      return (
        <span className="inline-flex shrink-0 items-center gap-1 rounded-md bg-emerald-100 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300">
          <CheckCircle2 className="h-3 w-3" />
          {res.httpCode ?? "OK"}
        </span>
      );
    }
    if (res.status === "restricted") {
      return (
        <span className="inline-flex shrink-0 items-center gap-1 rounded-md bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-700 dark:bg-amber-500/20 dark:text-amber-300">
          <ShieldAlert className="h-3 w-3" />
          {res.httpCode ?? "Защ."}
        </span>
      );
    }
    return (
      <span className="inline-flex shrink-0 items-center gap-1 rounded-md bg-red-100 px-1.5 py-0.5 text-[10px] font-semibold text-red-700 dark:bg-red-500/20 dark:text-red-300">
        <AlertTriangle className="h-3 w-3" />
        {res.httpCode ?? "Нет ответа"}
      </span>
    );
  };

  const dupEntryCount = duplicateGroups.reduce((sum, g) => sum + g.items.length, 0);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-2.5 backdrop-blur-sm sm:p-4">
      <div className="flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl sm:rounded-3xl dark:border-slate-800 dark:bg-slate-900">
        {/* Header */}
        <div className="flex items-center justify-between gap-2 border-b border-slate-200 px-3.5 py-3 sm:px-5 sm:py-4 dark:border-slate-800">
          <div className="min-w-0">
            <h2 className="truncate text-base font-bold sm:text-lg">
              Чистка и проверка сайтов
            </h2>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Проверка идёт локально с вашего устройства — пароли никуда не отправляются
            </p>
          </div>
          <button
            onClick={onClose}
            className="shrink-0 rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Backup banner */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-indigo-100 bg-indigo-50/60 px-3.5 py-2 text-[11px] text-indigo-800 sm:px-5 dark:border-indigo-500/20 dark:bg-indigo-950/30 dark:text-indigo-200">
          <span>Совет: перед массовой чисткой сохраните копию базы.</span>
          <button
            type="button"
            onClick={() => void handleBackupFirst()}
            className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-indigo-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-indigo-700 hover:bg-indigo-50 dark:border-indigo-500/40 dark:bg-slate-900 dark:text-indigo-300"
          >
            <Download className="h-3 w-3" />
            Бэкап (HTML)
          </button>
        </div>

        {/* Tabs */}
        <div className="grid grid-cols-3 gap-1 border-b border-slate-200 bg-slate-50 p-1.5 sm:px-3 dark:border-slate-800 dark:bg-slate-950/60">
          <button
            onClick={() => {
              setTab("urls");
              clearSelection();
            }}
            className={`flex min-w-0 flex-col items-center justify-center gap-0.5 rounded-xl px-1.5 py-1.5 text-[10px] font-semibold transition sm:flex-row sm:gap-1.5 sm:py-2 sm:text-xs ${
              tab === "urls"
                ? "bg-white text-indigo-600 shadow-sm dark:bg-slate-800 dark:text-indigo-400"
                : "text-slate-600 dark:text-slate-400"
            }`}
          >
            <Globe className="h-4 w-4 shrink-0" />
            <span className="max-w-full truncate">Сайты ({entriesWithUrl.length})</span>
          </button>
          <button
            onClick={() => {
              setTab("duplicates");
              clearSelection();
            }}
            className={`flex min-w-0 flex-col items-center justify-center gap-0.5 rounded-xl px-1.5 py-1.5 text-[10px] font-semibold transition sm:flex-row sm:gap-1.5 sm:py-2 sm:text-xs ${
              tab === "duplicates"
                ? "bg-white text-indigo-600 shadow-sm dark:bg-slate-800 dark:text-indigo-400"
                : "text-slate-600 dark:text-slate-400"
            }`}
          >
            <Copy className="h-4 w-4 shrink-0" />
            <span className="max-w-full truncate">Дубли ({dupEntryCount})</span>
          </button>
          <button
            onClick={() => {
              setTab("empty");
              clearSelection();
            }}
            className={`flex min-w-0 flex-col items-center justify-center gap-0.5 rounded-xl px-1.5 py-1.5 text-[10px] font-semibold transition sm:flex-row sm:gap-1.5 sm:py-2 sm:text-xs ${
              tab === "empty"
                ? "bg-white text-indigo-600 shadow-sm dark:bg-slate-800 dark:text-indigo-400"
                : "text-slate-600 dark:text-slate-400"
            }`}
          >
            <FileWarning className="h-4 w-4 shrink-0" />
            <span className="max-w-full truncate">Пустые ({emptyEntries.length})</span>
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-3.5 sm:p-5">
          {tab === "urls" && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={checking || entriesWithUrl.length === 0}
                  onClick={() => void handleCheckUrls()}
                  className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-indigo-500 disabled:opacity-50"
                >
                  {checking ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Play className="h-3.5 w-3.5" />
                  )}
                  {checking
                    ? "Проверяем сайты…"
                    : checkedList.length > 0
                    ? "Проверить заново"
                    : `Проверить все URL (${entriesWithUrl.length})`}
                </button>

                {checkedList.length > 0 && (
                  <div className="flex flex-wrap gap-1">
                    {(
                      [
                        { id: "issues", label: `Проблемные (${urlStats.issues})` },
                        { id: "restricted", label: `Защищ. (${urlStats.restricted})` },
                        { id: "ok", label: `Живые (${urlStats.ok})` },
                        { id: "all", label: `Все (${checkedList.length})` },
                      ] as { id: UrlFilter; label: string }[]
                    ).map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => setUrlFilter(f.id)}
                        className={`rounded-lg px-2 py-1 text-[11px] font-semibold transition ${
                          urlFilter === f.id
                            ? "bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900"
                            : "bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300"
                        }`}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {checkedList.length === 0 && !checking && (
                <div className="rounded-2xl border border-dashed border-slate-300 p-6 text-center text-xs text-slate-500 dark:border-slate-700">
                  Нажмите «Проверить все URL», чтобы найти мёртвые домены, ошибки 404/5xx и редиректы.
                </div>
              )}

              {checkedList.length > 0 && (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <span className="text-slate-500">
                      Показано: {filteredUrlItems.length}
                    </span>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={selectAllVisible}
                        className="font-semibold text-indigo-600 hover:underline dark:text-indigo-400"
                      >
                        Выбрать все ({filteredUrlItems.length})
                      </button>
                      {selectedIds.size > 0 && (
                        <button
                          type="button"
                          onClick={clearSelection}
                          className="text-slate-500 hover:underline"
                        >
                          Снять выбор
                        </button>
                      )}
                    </div>
                  </div>

                  {filteredUrlItems.length === 0 ? (
                    <div className="rounded-xl bg-slate-50 p-4 text-center text-xs text-slate-500 dark:bg-slate-800/50">
                      В этой категории записей нет.
                    </div>
                  ) : (
                    <div className="space-y-1.5">
                      {filteredUrlItems.map(({ entry, res }) => (
                        <label
                          key={entry.id}
                          className={`flex cursor-pointer items-start gap-2.5 rounded-xl border p-2.5 transition ${
                            selectedIds.has(entry.id)
                              ? "border-indigo-400 bg-indigo-50/50 dark:border-indigo-500/50 dark:bg-indigo-500/10"
                              : "border-slate-200 hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-800/40"
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={selectedIds.has(entry.id)}
                            onChange={() => toggleId(entry.id)}
                            className="mt-0.5 shrink-0 accent-indigo-600"
                          />
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="truncate text-xs font-semibold">
                                {entry.title || "Без названия"}
                              </span>
                              {renderStatusBadge(res)}
                              <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-500 dark:bg-slate-800">
                                {sectionName(entry.sectionId)}
                              </span>
                            </div>
                            <div className="mt-0.5 truncate text-[11px] text-slate-500">
                              {entry.url}
                            </div>
                            <div className="mt-0.5 text-[10px] text-slate-400">
                              {res.message}
                              {res.finalUrl ? ` → ${res.finalUrl}` : ""}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={(ev) => {
                              ev.preventDefault();
                              ev.stopPropagation();
                              void openExternalUrl(entry.url).catch((e) =>
                                toast(String(e), "error")
                              );
                            }}
                            title="Открыть в браузере"
                            className="shrink-0 rounded-lg border border-slate-200 p-1.5 text-slate-500 hover:border-indigo-400 hover:text-indigo-600 dark:border-slate-700"
                          >
                            <ExternalLink className="h-3.5 w-3.5" />
                          </button>
                        </label>
                      ))}
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          {tab === "duplicates" && (
            <div className="space-y-3">
              {duplicateGroups.length === 0 ? (
                <div className="rounded-2xl bg-emerald-50/70 p-6 text-center text-xs font-medium text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300">
                  Дубликатов не найдено!
                </div>
              ) : (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <span className="text-slate-500">
                      Групп дубликатов: {duplicateGroups.length}
                    </span>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={selectAllVisible}
                        className="font-semibold text-indigo-600 hover:underline dark:text-indigo-400"
                      >
                        Выбрать старые копии
                      </button>
                      {selectedIds.size > 0 && (
                        <button
                          type="button"
                          onClick={clearSelection}
                          className="text-slate-500 hover:underline"
                        >
                          Снять выбор
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="space-y-3">
                    {duplicateGroups.map((group) => (
                      <div
                        key={group.key}
                        className="rounded-2xl border border-slate-200 p-2.5 dark:border-slate-800"
                      >
                        <div className="mb-1.5 px-1 text-[11px] font-bold text-slate-600 dark:text-slate-300">
                          {group.label} ({group.items.length})
                        </div>
                        <div className="space-y-1">
                          {group.items.map((entry, idx) => (
                            <label
                              key={entry.id}
                              className={`flex cursor-pointer items-center gap-2 rounded-xl border px-2.5 py-2 text-xs transition ${
                                selectedIds.has(entry.id)
                                  ? "border-indigo-400 bg-indigo-50/50 dark:border-indigo-500/50 dark:bg-indigo-500/10"
                                  : "border-transparent bg-slate-50 hover:bg-slate-100 dark:bg-slate-800/50 dark:hover:bg-slate-800"
                              }`}
                            >
                              <input
                                type="checkbox"
                                checked={selectedIds.has(entry.id)}
                                onChange={() => toggleId(entry.id)}
                                className="shrink-0 accent-indigo-600"
                              />
                              <div className="min-w-0 flex-1">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="truncate font-semibold">
                                    {entry.title || "Без названия"}
                                  </span>
                                  {idx === 0 && (
                                    <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300">
                                      Свежее
                                    </span>
                                  )}
                                  <span className="rounded bg-slate-200/70 px-1.5 py-0.5 text-[10px] text-slate-600 dark:bg-slate-700 dark:text-slate-300">
                                    {sectionName(entry.sectionId)}
                                  </span>
                                </div>
                                <div className="truncate text-[11px] text-slate-500">
                                  {entry.login || entry.email || "—"} •{" "}
                                  {new Date(entry.updatedAt).toLocaleDateString("ru-RU")}
                                </div>
                              </div>
                            </label>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </div>
          )}

          {tab === "empty" && (
            <div className="space-y-3">
              {emptyEntries.length === 0 ? (
                <div className="rounded-2xl bg-emerald-50/70 p-6 text-center text-xs font-medium text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300">
                  Пустых или неполных записей нет!
                </div>
              ) : (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <span className="text-slate-500">
                      Без пароля или без логина/e-mail/сайта: {emptyEntries.length}
                    </span>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={selectAllVisible}
                        className="font-semibold text-indigo-600 hover:underline dark:text-indigo-400"
                      >
                        Выбрать все
                      </button>
                      {selectedIds.size > 0 && (
                        <button
                          type="button"
                          onClick={clearSelection}
                          className="text-slate-500 hover:underline"
                        >
                          Снять выбор
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="space-y-1.5">
                    {emptyEntries.map((entry) => (
                      <label
                        key={entry.id}
                        className={`flex cursor-pointer items-center gap-2.5 rounded-xl border p-2.5 transition ${
                          selectedIds.has(entry.id)
                            ? "border-indigo-400 bg-indigo-50/50 dark:border-indigo-500/50 dark:bg-indigo-500/10"
                            : "border-slate-200 hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-800/40"
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={selectedIds.has(entry.id)}
                          onChange={() => toggleId(entry.id)}
                          className="shrink-0 accent-indigo-600"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="truncate text-xs font-semibold">
                              {entry.title || "Без названия"}
                            </span>
                            <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-500 dark:bg-slate-800">
                              {sectionName(entry.sectionId)}
                            </span>
                          </div>
                          <div className="mt-0.5 text-[10px] text-amber-600 dark:text-amber-400">
                            {!entry.password.trim() ? "Нет пароля" : ""}
                            {!entry.password.trim() &&
                            !entry.login.trim() &&
                            !entry.email.trim() &&
                            !entry.url.trim()
                              ? " • "
                              : ""}
                            {!entry.login.trim() &&
                            !entry.email.trim() &&
                            !entry.url.trim()
                              ? "Нет логина, e-mail и сайта"
                              : ""}
                          </div>
                        </div>
                      </label>
                    ))}
                  </div>
                </>
              )}
            </div>
          )}
        </div>

        {/* Sticky batch action bar */}
        {selectedIds.size > 0 && (
          <div className="flex flex-wrap items-center gap-2 border-t border-slate-200 bg-slate-50 px-3.5 py-2.5 sm:px-5 dark:border-slate-800 dark:bg-slate-950">
            <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
              Выбрано: {selectedIds.size}
            </span>
            <div className="ml-auto flex flex-1 justify-end gap-2 sm:flex-none">
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleArchiveSelected()}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-indigo-300 bg-white px-3 py-2 text-xs font-semibold text-indigo-700 hover:bg-indigo-50 disabled:opacity-50 dark:border-indigo-500/40 dark:bg-slate-900 dark:text-indigo-300"
              >
                <Archive className="h-3.5 w-3.5 shrink-0" />
                <span>В «Архив»</span>
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleDeleteSelected()}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-red-600 px-3 py-2 text-xs font-semibold text-white hover:bg-red-500 disabled:opacity-50"
              >
                <Trash2 className="h-3.5 w-3.5 shrink-0" />
                <span>Удалить</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
