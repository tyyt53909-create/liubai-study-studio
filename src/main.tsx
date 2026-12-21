import {
  BookOpen,
  CalendarClock,
  CalendarDays,
  Check,
  GraduationCap,
  History,
  Layers,
  RotateCcw,
  Leaf,
  Pause,
  Play,
  Plus,
  Settings,
  Sun,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import type { Level, Snapshot, Task } from "../shared/domain";
import {
  addDays,
  capacity,
  finishEstimate,
  isoDay,
  weekStart,
} from "../shared/domain";
import { ExamsPage } from "./components/Exams";
import { FocusMode } from "./components/FocusMode";
import { HistoryPage } from "./components/History";
import { QuickCapture } from "./components/QuickCapture";
import { ShortcutHelp } from "./components/ShortcutHelp";
import { ReviewsPage } from "./components/Reviews";
import { Login } from "./components/Login";
import { PlanningPage } from "./components/Planning";
import { SchedulePage } from "./components/Schedule";
import { RoutineSettings } from "./components/Settings";
import { Subjects } from "./components/Subjects";
import { Detail } from "./components/TaskDetail";
import { Capture, TasksPage } from "./components/Tasks";
import { TodayPage } from "./components/Today";
import { api } from "./lib/api";
import { UIContext } from "./lib/context";
import { startNotifications } from "./lib/notifications";
import { sessionElapsed } from "./lib/session";
import { timeText } from "./lib/time";
import { dateLocale, t } from "./lib/i18n";
import {
  isTypingTarget,
  shortcutFromEvent,
  type ModalLayer,
} from "./lib/shortcuts";
import "./style.css";
const navKeys = [
  ["today", Sun],
  ["schedule", CalendarClock],
  ["tasks", Layers],
  ["exams", GraduationCap],
  ["reviews", RotateCcw],
  ["planning", CalendarDays],
  ["subjects", BookOpen],
  ["history", History],
  ["settings", Settings],
] as const;
function App() {
  const [authenticated, setAuthenticated] = useState(true);
  const [s, setS] = useState<Snapshot | null>(null),
    [page, setPage] = useState("today"),
    [selected, setSelected] = useState<string | null>(() => {
      const t = new URLSearchParams(location.search).get("task");
      return t && /^[0-9a-f-]{36}$/i.test(t) ? t : null;
    }),
    [capture, setCapture] = useState(false),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [now, setNow] = useState(Date.now()),
    [filter, setFilter] = useState("open"),
    [search, setSearch] = useState(""),
    [historyFilter, setHistoryFilter] = useState("all"),
    [examId, setExamId] = useState<string | null>(null),
    [focus, setFocus] = useState(false),
    [quick, setQuick] = useState(false),
    [help, setHelp] = useState(false),
    [scheduleDate, setScheduleDate] = useState<string | null>(null);
  const offset = useRef(0),
    fetchVersion = useRef(0);
  const [notice, setNotice] = useState("");
  const [online, setOnline] = useState(() => navigator.onLine),
    [busyNote, setBusyNote] = useState(""),
    [showBusy, setShowBusy] = useState(false);
  const busyRef = useRef(false);
  const selectedRef = useRef(selected);
  selectedRef.current = selected;
  const addTaskButton = useRef<HTMLButtonElement>(null);
  const quickReturn = useRef<HTMLElement | null>(null);
  const helpReturn = useRef<HTMLElement | null>(null);
  const shortcutLive = useRef({
    enabled: false,
    timerRunning: false,
    focus: false,
    quick: false,
    help: false,
  });
  useEffect(() => {
    if (!focus) return;
    const leave = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.isComposing || e.keyCode === 229) return;
      if (e.defaultPrevented) return;
      const target = e.target as HTMLElement | null;
      const field = target?.closest<HTMLInputElement | HTMLTextAreaElement>(
        "input:not([type=checkbox]):not([type=radio]), textarea",
      );
      if (field && field.value) {
        e.preventDefault();
        field.blur();
        return;
      }
      e.preventDefault();
      setFocus(false);
    };
    window.addEventListener("keydown", leave);
    return () => window.removeEventListener("keydown", leave);
  }, [focus]);
  useEffect(() => {
    if (focus || (!selected && !capture)) return;
    const dismiss = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.isComposing || e.keyCode === 229) return;
      if (e.defaultPrevented) return;
      const panel = document.querySelector<HTMLElement>(
        capture ? ".editor.capture" : ".editor.task-detail",
      );
      const target = e.target as HTMLElement | null;
      const field = target?.closest<
        HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement
      >("input:not([type=checkbox]):not([type=radio]), textarea, select");
      if (field && !panel?.contains(field)) return;
      e.preventDefault();
      // First Escape only leaves a field that holds typed text, so a draft is
      // never discarded by a single key press.
      const typed =
        field instanceof HTMLTextAreaElement ||
        (field instanceof HTMLInputElement &&
          ["text", "search", "number"].includes(field.type));
      if (field && typed && field.value) {
        field.blur();
        panel?.focus();
        return;
      }
      if (capture) {
        setCapture(false);
        addTaskButton.current?.focus();
      } else {
        const id = selected;
        setSelected(null);
        requestAnimationFrame(() =>
          document
            .querySelector<HTMLElement>(`[data-task-id="${id}"]`)
            ?.focus(),
        );
      }
    };
    window.addEventListener("keydown", dismiss);
    return () => window.removeEventListener("keydown", dismiss);
  }, [selected, capture, focus]);
  async function refresh() {
    const version = ++fetchVersion.current;
    const data = await api(
      "/state" +
        (selectedRef.current
          ? "?taskId=" + encodeURIComponent(selectedRef.current)
          : ""),
    );
    if (version !== fetchVersion.current) return;
    offset.current = new Date(data.now).getTime() - Date.now();
    if (
      selectedRef.current &&
      !data.tasks.some((t: Task) => t.id === selectedRef.current)
    ) {
      setSelected(null);
      setNotice("找不到該任務，可能已不存在。");
    }
    setS(data);
    setOnline(true);
    setNow(Date.now() + offset.current);
  }
  function poll() {
    refresh().catch(() => setOnline(false));
  }
  useEffect(() => {
    if (selected || capture) window.scrollTo({ top: 0, behavior: "instant" });
  }, [selected, capture]);
  useEffect(() => {
    if (!authenticated) return;
    if (!navigator.onLine) setOnline(false);
    refresh().catch((e) => setError(e.message));
    const tick = setInterval(() => setNow(Date.now() + offset.current), 1000);
    const timer = setInterval(poll, 15000);
    const wentOffline = () => setOnline(false);
    const cameOnline = () => poll();
    window.addEventListener("online", cameOnline);
    window.addEventListener("offline", wentOffline);
    return () => {
      clearInterval(tick);
      clearInterval(timer);
      window.removeEventListener("online", cameOnline);
      window.removeEventListener("offline", wentOffline);
    };
  }, [authenticated]);
  useEffect(() => {
    const required = () => {
      setAuthenticated(false);
      setS(null);
    };
    window.addEventListener("study-auth-required", required);
    return () => window.removeEventListener("study-auth-required", required);
  }, []);
  useEffect(() => {
    if (authenticated) return startNotifications();
  }, [authenticated]);
  useEffect(() => {
    document.documentElement.lang = s?.locale === "en" ? "en" : "zh-Hant";
  }, [s?.locale]);
  useEffect(() => {
    if (authenticated) refresh().catch((e) => setError(e.message));
    const url = new URL(location.href);
    if (selected) url.searchParams.set("task", selected);
    else url.searchParams.delete("task");
    history.replaceState(null, "", url);
  }, [selected, authenticated]);
  useEffect(() => {
    const open = (e: MessageEvent) => {
      if (e.data?.type === "OPEN_TASK") {
        setSelected(e.data.taskId);
        setCapture(false);
      }
    };
    navigator.serviceWorker?.addEventListener("message", open);
    return () => navigator.serviceWorker?.removeEventListener("message", open);
  }, []);
  useEffect(() => {
    if (!busy) {
      setShowBusy(false);
      setBusyNote("");
      return;
    }
    // Only surface the indicator for slow operations so quick saves stay quiet.
    const timer = setTimeout(() => setShowBusy(true), 400);
    return () => clearTimeout(timer);
  }, [busy]);
  async function run(fn: () => Promise<unknown>, after?: () => void) {
    if (busyRef.current) {
      setBusyNote(
        s?.locale === "en"
          ? "Still saving the previous action…"
          : "上一個操作仍在處理，請稍候…",
      );
      return;
    }
    busyRef.current = true;
    setBusy(true);
    setError("");
    try {
      await fn();
      await refresh();
      after?.();
    } catch (e) {
      const message = (e as Error).message;
      if (e instanceof TypeError) setOnline(false);
      setError(message);
      window.scrollTo({ top: 0, behavior: "instant" });
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }
  function go(p: string) {
    setPage(p);
    setExamId(null);
    setSelected(null);
    setCapture(false);
    setQuick(false);
    setHelp(false);
    setError("");
    window.scrollTo({ top: 0, behavior: "instant" });
  }
  function rememberFocus(slot: { current: HTMLElement | null }) {
    slot.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
  }
  function restoreFocus(slot: { current: HTMLElement | null }, fallback?: HTMLElement | null) {
    const back = slot.current && document.contains(slot.current) ? slot.current : fallback;
    requestAnimationFrame(() => back?.focus());
  }
  function openQuick() {
    rememberFocus(quickReturn);
    setQuick(true);
    setHelp(false);
  }
  function closeQuick() {
    setQuick(false);
    restoreFocus(quickReturn, addTaskButton.current);
  }
  function openHelp() {
    rememberFocus(helpReturn);
    setHelp(true);
  }
  function closeHelp() {
    setHelp(false);
    restoreFocus(helpReturn, addTaskButton.current);
  }
  shortcutLive.current.enabled = Boolean(authenticated && s);
  shortcutLive.current.focus = focus;
  shortcutLive.current.quick = quick;
  shortcutLive.current.help = help;
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.isComposing || event.keyCode === 229) return;
      const live = shortcutLive.current;
      if (!live.enabled) return;
      if (event.key === "Escape") {
        if (live.help) {
          event.preventDefault();
          event.stopImmediatePropagation();
          closeHelp();
          return;
        }
        if (live.quick) {
          event.preventDefault();
          event.stopImmediatePropagation();
          closeQuick();
        }
        return;
      }
      const layer: ModalLayer = live.help
        ? "help"
        : live.quick
          ? "capture"
          : live.focus
            ? "focus"
            : "none";
      const action = shortcutFromEvent(event, {
        typing: isTypingTarget(event.target),
        timerRunning: live.timerRunning,
        layer,
      });
      if (!action) return;
      event.preventDefault();
      if (action.type === "capture") {
        if (live.quick) {
          document.getElementById("quick-capture-title")?.focus();
          return;
        }
        openQuick();
        return;
      }
      if (action.type === "help") {
        if (live.help) closeHelp();
        else openHelp();
        return;
      }
      if (action.type === "tab") {
        go(action.page);
        return;
      }
      if (action.type === "focus") setFocus(true);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);
  const shellLocale = s?.locale ?? "zh-Hant";
  const dict = t(shellLocale);
  if (!authenticated)
    return (
      <Login
        locale={shellLocale}
        onLogin={() => {
          setError("");
          setAuthenticated(true);
        }}
      />
    );
  if (!s)
    return (
      <main className="loading">
        <Leaf />
        <h1>{dict.brand}</h1>
        <p>{error || dict.loading}</p>
        {error && (
          <button onClick={() => refresh().catch((e) => setError(e.message))}>
            {dict.reconnect}
          </button>
        )}
      </main>
    );
  const day = isoDay(new Date(now)),
    flex = capacity(s, day, "FLEXIBLE", now),
    eng = capacity(s, day, "ENGLISH", now),
    finish = finishEstimate(s, day, now);
  const active = s.sessions.find((x) =>
    ["RUNNING", "PAUSED"].includes(x.state),
  );
  const activeTask = s.tasks.find((t) => t.id === active?.task_id);
  shortcutLive.current.timerRunning = active?.state === "RUNNING";
  shortcutLive.current.enabled = true;
  const open = s.tasks.filter(
    (t) => !["COMPLETED", "CANCELLED"].includes(t.status),
  );
  const unscheduled = open.filter(
    (t) => s.plans.find((p) => p.task_id === t.id)?.level === "UNSCHEDULED",
  );
  const chosen = s.tasks.find((t) => t.id === selected);
  const sorted = (list: Task[]) =>
    [...list].sort((a, b) => {
      if (a.id === activeTask?.id) return -1;
      if (b.id === activeTask?.id) return 1;
      if ((a.priority_date === day) !== (b.priority_date === day))
        return a.priority_date === day ? -1 : 1;
      return b.created_at.localeCompare(a.created_at);
    });
  const planTask = (t: Task, level: Level, on_date = day) => {
    const p = s.plans.find((p) => p.task_id === t.id);
    const keepFixed = level === "DAY" && p?.level === "FIXED";
    return api("/tasks/" + t.id + "/plan", "PUT", {
      level: keepFixed ? "FIXED" : level,
      on_date: level === "UNSCHEDULED" ? null : on_date,
      fixed_time: keepFixed ? p.fixed_time : level === "FIXED" ? "20:00" : null,
      remind_at_start: keepFixed ? !!p.remind_at_start : undefined,
    });
  };
  const togglePriority = (t: Task) =>
    api("/tasks/" + t.id + "/priority", "PUT", {
      priority_date: t.priority_date === day ? null : day,
    });
  let tasks = s.tasks
    .filter((t) => {
      const p = s.plans.find((p) => p.task_id === t.id)!;
      if (filter === "open") return open.includes(t);
      if (filter === "unscheduled")
        return open.includes(t) && p.level === "UNSCHEDULED";
      if (filter === "week")
        return (
          open.includes(t) &&
          ((p.level === "WEEK" && p.on_date === weekStart(day)) ||
            (["DAY", "FIXED"].includes(p.level) &&
              p.on_date! >= weekStart(day) &&
              p.on_date! < addDays(weekStart(day), 7)))
        );
      if (filter === "month")
        return open.includes(t) && p.on_date?.slice(0, 7) === day.slice(0, 7);
      if (filter === "progress") return t.status === "IN_PROGRESS";
      if (filter === "completed") return t.status === "COMPLETED";
      if (filter === "cancelled") return t.status === "CANCELLED";
      return open.includes(t) && p.level !== "UNSCHEDULED";
    })
    .filter((t) => t.title.toLowerCase().includes(search.toLowerCase()));
  return (
    <UIContext.Provider
      value={{
        s,
        now,
        active,
        activeTask,
        busy,
        day,
        eng,
        flex,
        open,
        run,
         planTask,
         togglePriority,
         sorted,
        setSelected,
        setCapture,
        setNotice,
        openExam: (id) => {
          go("exams");
          setExamId(id);
        },
        openSchedule: (date) => {
          if (date) setScheduleDate(date);
          go("schedule");
        },
        scheduleDate,
        focus,
        setFocus,
      }}
    >
      {focus && activeTask ? (
        <>
          {!online && (
            <div className="offline-banner focus-offline" role="status">
              {dict.offlineBanner}
            </div>
          )}
          {error && (
            <div className="error focus-error" role="alert">
              {error}
              <button aria-label="關閉錯誤" onClick={() => setError("")}>
                <X size={16} />
              </button>
            </div>
          )}
          <FocusMode />
        </>
      ) : (
      <div
        className={"app-shell" + (activeTask ? " has-active-bar" : "")}
        aria-busy={busy}
      >
        <aside className="sidebar">
          <div className="brand">
            <span className="brand-mark" aria-hidden="true">
              <Leaf size={20} />
            </span>
            <span>
              {dict.brand}
              <small>{dict.brandSub}</small>
            </span>
          </div>
          <p className="sidebar-caption">{dict.brandCaption}</p>
          <nav aria-label={s.locale === "en" ? "Main" : "主導覽"}>
            {navKeys.map(([key, Icon]) => (
              <button
                key={key}
                aria-current={page === key ? "page" : undefined}
                className={page === key ? "current" : ""}
                onClick={() => go(key)}
              >
                <Icon size={19} />
                <span>{dict.nav[key]}</span>
                {key === "tasks" && <small>{open.length}</small>}
              </button>
            ))}
          </nav>
          <div className="sidebar-footer">
            <span className="connection-status" role="status">
              <span
                className={"connection-dot" + (online ? "" : " offline")}
                aria-hidden="true"
              />
              {online ? dict.personalSpace : dict.offline}
            </span>
            <p>{dict.brandFooter}</p>
            <button
              className="text-button"
              onClick={() =>
                run(async () => {
                  await api("/auth/logout", "POST");
                  setAuthenticated(false);
                  setS(null);
                })
              }
            >
              {dict.logout}
            </button>
          </div>
        </aside>
        <main className="main">
          <header className={"page-header" + (page === "subjects" ? " compact-header" : "")}>
            <div>
              <p className="date-line">
                {new Date(now).toLocaleDateString(dateLocale(s.locale), {
                  timeZone: "Asia/Hong_Kong",
                  year: "numeric",
                  month: "long",
                  day: "numeric",
                  weekday: "long",
                })}
              </p>
              {page !== "subjects" && <h1>{dict.nav[page as keyof typeof dict.nav]}</h1>}
            </div>
            {page === "tasks" && (
              <input
                type="search"
                aria-label="搜尋任務"
                className="search header-search"
                placeholder="找一個任務…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            )}
            <button
              ref={addTaskButton}
              className="quick-capture-trigger"
              aria-haspopup="dialog"
              aria-expanded={quick}
              onClick={() => {
                if (quick) closeQuick();
                else openQuick();
              }}
            >
              <Plus size={18} />
              <span>{dict.quickCapture}</span>
            </button>
          </header>
          {!online && (
            <div className="offline-banner" role="status">
              {dict.offlineBanner}
            </div>
          )}
          {(busyNote || showBusy) && (
            <div className="busy-pill" role="status" aria-live="polite">
              {busyNote || dict.saving}
            </div>
          )}
          {error && (
            <div className="error" role="alert">
              {error}
              <button aria-label="關閉錯誤" onClick={() => setError("")}>
                <X size={16} />
              </button>
            </div>
          )}
          {notice && (
            <div className="notice" role="status">
              {notice}
              <button aria-label="關閉提示" onClick={() => setNotice("")}>
                <X size={16} />
              </button>
            </div>
          )}
          {capture && (
            <Capture
              onSaved={(onDate) => {
                setCapture(false);
                setSearch("");
                setFilter(onDate ? "open" : "unscheduled");
                setNotice(onDate ? `任務已安排在 ${onDate}。` : "任務已存到未安排。");
              }}
            />
          )}
          {chosen && <Detail key={chosen.id} t={chosen} />}
          <div className={chosen ? "behind-detail" : ""}>
            {page === "today" && <TodayPage go={go} setFilter={setFilter} />}
            {page === "schedule" && <SchedulePage />}
            {page === "tasks" && (
              <TasksPage
                filter={filter}
                setFilter={setFilter}
                search={search}
                tasks={tasks}
              />
            )}
            {page === "exams" && (
              <ExamsPage examId={examId} setExamId={setExamId} />
            )}
            {page === "reviews" && <ReviewsPage />}
            {page === "planning" && <PlanningPage />}
            {page === "subjects" && <Subjects />}
            {page === "history" && <HistoryPage />}
            {page === "settings" && <RoutineSettings />}
          </div>
          <footer className="content-footer">
            <p>留一點空間，給真正的學習。</p>
            <button
              type="button"
              className="text-button shortcut-link"
              onClick={openHelp}
            >
              {dict.shortcuts}
            </button>
          </footer>
        </main>
        {activeTask && (
          <div className="active-bar" role="region" aria-label="目前學習">
            <button
              className="active-title"
              onClick={() => {
                setSelected(activeTask.id);
                setCapture(false);
              }}
            >
              <span
                className={
                  active?.state === "RUNNING" ? "live-dot" : "paused-dot"
                }
              />
              <span>
                {activeTask.title}
                <small>
                  {active?.state === "RUNNING" ? "正在學習" : "已暫停"}
                </small>
              </span>
            </button>
            <strong>{timeText(sessionElapsed(s, active, now))}</strong>
            <button
              disabled={busy}
              onClick={() => setFocus(true)}
            >
              專注
            </button>
            <button
              disabled={busy}
              aria-label={
                active?.state === "RUNNING" ? "暫停目前學習" : "恢復目前學習"
              }
              onClick={() =>
                run(() =>
                  api("/tasks/" + activeTask.id + "/action", "POST", {
                    action: active?.state === "RUNNING" ? "pause" : "resume",
                  }),
                )
              }
            >
              {active?.state === "RUNNING" ? (
                <Pause size={17} />
              ) : (
                <Play size={17} />
              )}
            </button>
            <button
              disabled={busy}
              onClick={() =>
                run(() =>
                  api("/tasks/" + activeTask.id + "/action", "POST", {
                    action: "stop",
                  }),
                )
              }
            >
              暫時停止
            </button>
            <button
              className="active-complete"
              disabled={busy}
              aria-label={`完成「${activeTask.title}」`}
              onClick={() =>
                run(
                  () =>
                    api("/tasks/" + activeTask.id + "/action", "POST", {
                      action: "complete",
                    }),
                  () => setNotice(`已完成「${activeTask.title}」。`),
                )
              }
            >
              <Check size={16} />
              <span>完成</span>
            </button>
          </div>
        )}
      </div>
      )}
      {quick && (
        <QuickCapture
          error={error}
          onClearError={() => setError("")}
          onClose={closeQuick}
        />
      )}
      {help && <ShortcutHelp onClose={closeHelp} />}
    </UIContext.Provider>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
