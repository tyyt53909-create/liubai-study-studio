import { useEffect, useState } from "react";
import { fmtMin, isoDay, type Plan, type Task } from "../../shared/domain";
import type { WeekSummary } from "../../shared/ownership";
import { api } from "../lib/api";
import { useUI } from "../lib/context";
import { t as i18n } from "../lib/i18n";
import { humanDate } from "../lib/time";
import { NextTask } from "./Workflow";
import { ManualReview, ReviewRows } from "./Reviews";
const kinds: Record<string, string> = {
  CREATED: "建立任務",
  PLAN_CHANGED: "調整安排",
  SESSION_STARTED: "開始學習",
  SESSION_PAUSED: "暫停",
  SESSION_RESUMED: "恢復學習",
  SESSION_STOPPED: "停止學習",
  COMPLETED: "完成任務",
  CANCELLED: "取消任務",
};
type TaskEvent = {
  id: string;
  task_id: string;
  kind: string;
  occurred_at: string;
  title: string;
  subject_id: string;
  before_plan: Plan | null;
  after_plan: Plan | null;
  session_note?: string | null;
  session_source?: string | null;
  session_minutes?: number;
};
const planText = (p: Plan, locale: "zh-Hant" | "en") => {
  const level = i18n(locale).level[p.level];
  return `${level}${p.on_date ? " · " + p.on_date : ""}${p.fixed_time ? " " + p.fixed_time : ""}`;
};
function EventRow({ event, open }: { event: TaskEvent; open?: () => void }) {
  const { s } = useUI();
  const locale = s.locale;
  return (
    <article className="history-row">
      <div>
        {open ? (
          <button className="task-title" onClick={open}>
            {event.title}
          </button>
        ) : (
          <strong>{kinds[event.kind] || event.kind}</strong>
        )}
        <p>
          {open && (kinds[event.kind] || event.kind) + " · "}
          <time>{humanDate(event.occurred_at, locale)}</time>
        </p>
        {event.before_plan && event.after_plan && (
          <p className="muted">
            {planText(event.before_plan, locale)} →{" "}
            {planText(event.after_plan, locale)}
          </p>
        )}
        {event.session_source === "MANUAL" && event.kind === "SESSION_STOPPED" && (
          <p className="muted">
            手動補錄
            {event.session_minutes
              ? " · " + Math.round(event.session_minutes * 10) / 10 + " 分鐘"
              : ""}
          </p>
        )}
        {event.session_note && (
          <p className="checkpoint-note">續讀備註：{event.session_note}</p>
        )}
      </div>
    </article>
  );
}
export function Timeline({ task }: { task: Task }) {
  const [expanded, setExpanded] = useState(false),
    [items, setItems] = useState<TaskEvent[]>([]),
    [offset, setOffset] = useState(0),
    [more, setMore] = useState(false),
    [error, setError] = useState("");
  useEffect(() => {
    if (!expanded) return;
    let live = true;
    api(`/history/tasks?task=${task.id}&offset=${offset}`)
      .then((r) => {
        if (live) {
          setItems(r.items);
          setMore(r.hasMore);
          setError("");
        }
      })
      .catch((e) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [expanded, task.id, task.updated_at, offset]);
  return (
    <details
      className="timeline"
      onToggle={(e) => setExpanded(e.currentTarget.open)}
    >
      <summary>任務時間線</summary>
      {["COMPLETED", "CANCELLED"].includes(task.status) &&
        !task.completed_at &&
        !task.cancelled_at && <p>v0.2 前，精確時間未知</p>}
      {error && <p role="alert">{error}</p>}
      {items.map((e) => (
        <EventRow key={e.id} event={e} />
      ))}
      {!items.length && !error && (
        <p className="muted">尚無 v0.2 事件；舊資料保留原樣。</p>
      )}
      <Pager offset={offset} more={more} setOffset={setOffset} />
    </details>
  );
}
function Pager({
  offset,
  more,
  setOffset,
}: {
  offset: number;
  more: boolean;
  setOffset: (n: number) => void;
}) {
  return (
    <div className="history-pagination">
      {offset > 0 && (
        <button onClick={() => setOffset(Math.max(0, offset - 30))}>
          上一頁
        </button>
      )}
      {more && <button onClick={() => setOffset(offset + 30)}>下一頁</button>}
    </div>
  );
}
export function ArchiveTasks({
  status,
  search = "",
  legacy = false,
  subject = "",
}: {
  status?: string;
  search?: string;
  legacy?: boolean;
  subject?: string;
}) {
  const { s, setSelected } = useUI();
  const [data, setData] = useState<{ items: Task[]; hasMore: boolean }>({
      items: [],
      hasMore: false,
    }),
    [offset, setOffset] = useState(0),
    [error, setError] = useState("");
  useEffect(() => {
    setOffset(0);
  }, [status, subject, legacy, search]);
  useEffect(() => {
    let live = true;
    api(
      `/history/archive?search=${encodeURIComponent(search)}&offset=${offset}${status ? "&status=" + status : ""}${legacy ? "&legacy=true" : ""}${subject ? "&subject=" + subject : ""}`,
    )
      .then((r) => {
        if (live) {
          setData(r);
          setError("");
        }
      })
      .catch((e) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [status, offset, subject, legacy, search]);
  return (
    <>
      {error && <p role="alert">{error}</p>}
      {data.items.map((t) => (
        <article className="history-row" key={t.id}>
          <button className="task-title" onClick={() => setSelected(t.id)}>
            {t.title}
          </button>
          <p>
            {s.subjects.find((x) => x.id === t.subject_id)?.name ?? "未分類"} ·{" "}
            {i18n(s.locale).status[t.status]} ·{" "}
            {t.completed_at || t.cancelled_at
              ? humanDate((t.completed_at || t.cancelled_at)!, s.locale)
              : "v0.2 前，精確時間未知"}
          </p>
          {t.status === "COMPLETED" && <NextTask t={t} />}
        </article>
      ))}
      {!data.items.length && <p className="muted">沒有符合的任務。</p>}
      <Pager offset={offset} more={data.hasMore} setOffset={setOffset} />
    </>
  );
}
function WeeklyReview() {
  const { setNotice } = useUI();
  const [weeks, setWeeks] = useState<WeekSummary[] | null>(null);
  const [error, setError] = useState("");
  const [exporting, setExporting] = useState(false);
  useEffect(() => {
    let live = true;
    api("/history/weeks")
      .then((result) => {
        if (live) setWeeks(result.weeks);
      })
      .catch((e) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, []);
  async function exportCsv() {
    setExporting(true);
    setError("");
    try {
      const response = await fetch("/api/history/export.csv");
      if (response.status === 401) {
        window.dispatchEvent(new Event("study-auth-required"));
        throw new Error("請先登入私人學習空間");
      }
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new Error(body.error || "暫時無法匯出");
      }
      // Keep the raw bytes. response.text() drops the UTF-8 BOM Excel needs.
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = `liubai-history-${isoDay()}.csv`;
      link.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setNotice((e as Error).message);
    } finally {
      setExporting(false);
    }
  }
  return (
    <section className="week-review" aria-labelledby="week-review-title">
      <div className="week-review-head">
        <h2 id="week-review-title">每週學習回顧</h2>
        <button type="button" disabled={exporting} onClick={() => void exportCsv()}>
          匯出學習紀錄（CSV）
        </button>
      </div>
      <p className="hint">香港時區 · 星期一至星期日 · 實際學習分鐘</p>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {weeks && (
        <div className="week-list">
          {weeks.map((week) => (
            <article className="week-card" key={week.start}>
              <h3>
                {week.current ? "本週" : "較早"} · {week.start} 至 {week.end}
              </h3>
              <p>
                實際 <strong>{fmtMin(week.minutes)}</strong> 分鐘 · 完成{" "}
                <strong>{week.completed}</strong> 個任務
              </p>
              {week.subjects.length > 0 && (
                <p className="week-subjects">
                  {week.subjects
                    .map((subject) => `${subject.name} ${fmtMin(subject.minutes)}`)
                    .join(" · ")}
                </p>
              )}
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
export function HistoryPage() {
  const { s, setSelected } = useUI();
  const [kind, setKind] = useState("tasks"),
    [period, setPeriod] = useState("all"),
    [subject, setSubject] = useState(""),
    [offset, setOffset] = useState(0),
    [revision, setRevision] = useState(0),
    [error, setError] = useState(""),
    [search, setSearch] = useState(""),
    [query, setQuery] = useState("");
  const [data, setData] = useState<{
    items: any[];
    hasMore: boolean;
    completedThisMonth?: number;
  }>({ items: [], hasMore: false });
  useEffect(() => {
    const timer = setTimeout(() => {
      if (search.trim() === query) return;
      setQuery(search.trim());
      setOffset(0);
    }, 250);
    return () => clearTimeout(timer);
  }, [search, query]);
  useEffect(() => {
    let live = true;
    setError("");
    api(
      `/history/${kind}?period=${period}&offset=${offset}${subject ? "&subject=" + subject : ""}${query ? "&search=" + encodeURIComponent(query) : ""}`,
    )
      .then((r) => live && setData(r))
      .catch((e) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [kind, period, subject, offset, revision, query]);
  const change = (set: (v: string) => void, v: string) => {
    setData({ items: [], hasMore: false });
    set(v);
    setOffset(0);
  };
  return (
    <>
      <WeeklyReview />
      <div className="tabs">
        {[
          ["tasks", "任務紀錄"],
          ["reviews", "複習紀錄"],
        ].map(([v, l]) => (
          <button
            key={v}
            className={kind === v ? "selected" : ""}
            onClick={() => change(setKind, v)}
          >
            {l}
          </button>
        ))}
      </div>
      {kind === "reviews" && (
        <ManualReview onSaved={() => setRevision((v) => v + 1)} />
      )}
      <div className="history-filters">
        <div className="tabs">
          {[
            ["all", "全部"],
            ["week", "本週"],
            ["month", "本月"],
          ].map(([v, l]) => (
            <button
              key={v}
              className={period === v ? "selected" : ""}
              onClick={() => change(setPeriod, v)}
            >
              {l}
            </button>
          ))}
        </div>
        <label className="history-search">
          搜尋紀錄
          <input
            type="search"
            className="search"
            placeholder={kind === "tasks" ? "任務名稱…" : "Topic 或備註…"}
            value={search}
            maxLength={200}
            onChange={(e) => setSearch(e.target.value)}
          />
        </label>
        <label>
          科目篩選
          <select
            value={subject}
            onChange={(e) => change(setSubject, e.target.value)}
          >
            <option value="">所有科目</option>
            {s.subjects.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {kind === "tasks" ? (
        <>
          {query ? (
            <section className="history-matches" aria-label="符合的已完成任務">
              <h3>已完成的任務</h3>
              <ArchiveTasks status="COMPLETED" search={query} subject={subject} />
              <h3>學習與安排紀錄</h3>
            </section>
          ) : (
            <p>
              本月完成 <strong>{data.completedThisMonth ?? 0}</strong> 個任務{" "}
              <span className="muted">· 按實際完成時間</span>
            </p>
          )}
          {data.items.map((e) => (
            <div key={e.id}>
              <span className="muted">
                {s.subjects.find((x) => x.id === e.subject_id)?.name}
              </span>
              <EventRow event={e} open={() => setSelected(e.task_id)} />
            </div>
          ))}
        </>
      ) : query && !data.items.length ? (
        <p className="muted">沒有符合「{query}」的複習紀錄。</p>
      ) : (
        <ReviewRows reviews={data.items} />
      )}
      {!data.items.length && kind === "tasks" && (
        <p className="muted">
          {query ? `此期間沒有符合「${query}」的紀錄。` : "此期間尚無任務事件。"}
        </p>
      )}
      <Pager offset={offset} more={data.hasMore} setOffset={setOffset} />
      {kind === "tasks" && period === "all" && !query && (
        <details>
          <summary>v0.2 前時間未知的已結束任務</summary>
          <ArchiveTasks legacy subject={subject} />
        </details>
      )}
    </>
  );
}
