import { CalendarPlus, Plus } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  addDays,
  fmtMin,
  overdueTasks,
  planIncludes,
  weekStart,
  type Task,
} from "../../shared/domain";

import { useUI } from "../lib/context";
import { List, TaskCard } from "./Tasks";

const dayLabel = (d: string) =>
  new Date(`${d}T12:00:00+08:00`).toLocaleDateString("zh-HK", {
    weekday: "short",
    month: "numeric",
    day: "numeric",
  });

function AssignPicker({
  date,
  candidates,
  onClose,
}: {
  date: string;
  candidates: Task[];
  onClose: () => void;
}) {
  const { s, busy, run, planTask, setNotice, setCapture } = useUI();
  const [query, setQuery] = useState("");
  const first = useRef<HTMLElement | null>(null);
  useEffect(() => {
    first.current?.focus();
  }, []);
  const q = query.trim().toLowerCase();
  const shown = q
    ? candidates.filter((t) => t.title.toLowerCase().includes(q))
    : candidates;
  const label = dayLabel(date);
  return (
    <div
      className="assign-picker"
      role="group"
      aria-label={`安排任務到 ${label}`}
      onKeyDown={(e) => {
        if (e.key !== "Escape" || e.nativeEvent.isComposing) return;
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }}
    >
      {candidates.length > 6 && (
        <input
          ref={(el) => {
            first.current = el;
          }}
          type="search"
          className="search"
          aria-label="篩選可安排的任務"
          placeholder="篩選任務…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      )}
      {candidates.length ? (
        <ul className="assign-options">
          {shown.map((t, i) => {
            const plan = s.plans.find((p) => p.task_id === t.id)!;
            const subject = s.subjects.find((x) => x.id === t.subject_id);
            return (
              <li key={t.id}>
                <button
                  ref={(el) => {
                    if (i === 0 && candidates.length <= 6) first.current = el;
                  }}
                  disabled={busy}
                  aria-label={`安排「${t.title}」到 ${label}`}
                  onClick={() =>
                    run(
                      () => planTask(t, "DAY", date),
                      () => {
                        setNotice(`已安排「${t.title}」到 ${label}。`);
                        onClose();
                      },
                    )
                  }
                >
                  <span className={"subject-dot " + (subject?.color ?? "blue")} />
                  <span className="assign-copy">
                    <strong>{t.title}</strong>
                    <small>
                      {subject?.name ?? "未分類"} ·{" "}
                      {t.estimated === null
                        ? "未估時"
                        : fmtMin(t.remaining) + " 分鐘"}{" "}
                      · {plan.level === "WEEK" ? "本週" : "未安排"}
                    </small>
                  </span>
                  <Plus size={16} aria-hidden="true" />
                </button>
              </li>
            );
          })}
          {!shown.length && <li className="muted">沒有符合「{query}」的任務。</li>}
        </ul>
      ) : (
        <p className="muted">
          沒有未安排或本週的任務。
          <button className="text-button" onClick={() => setCapture(true)}>
            新增任務
          </button>
        </p>
      )}
    </div>
  );
}

export function PlanningPage() {
  const { s, day, open, setCapture } = useUI();
  const [picking, setPicking] = useState<string | null>(null);
  const toggles = useRef<Record<string, HTMLButtonElement | null>>({});
  const week = weekStart(day);
  const planOf = (t: Task) => s.plans.find((p) => p.task_id === t.id)!;
  const overdue = overdueTasks(s, day);
  const candidates = open
    .filter((t) => {
      const p = planOf(t);
      return (
        p.level === "UNSCHEDULED" || (p.level === "WEEK" && p.on_date === week)
      );
    })
    .sort(
      (a, b) =>
        Number(planOf(a).level !== "WEEK") - Number(planOf(b).level !== "WEEK") ||
        b.created_at.localeCompare(a.created_at),
    );
  const close = (d: string) => {
    setPicking(null);
    requestAnimationFrame(() => toggles.current[d]?.focus());
  };

  return (
    <>
      {overdue.length > 0 && (
        <section className="overdue-section planning-overdue" aria-label="之前未完成">
          <div className="section-heading">
            <h2>
              之前未完成 <span className="count">{overdue.length}</span>
            </h2>
          </div>
          <p className="hint">保留原本日期；開始或改期後才會移到新的一天。</p>
          <div className="task-list">
            {overdue.map((t) => (
              <TaskCard key={t.id} t={t} />
            ))}
          </div>
        </section>
      )}
      <section className="planning-pool">
        <div className="section-heading">
          <h2>本月與本週待安排</h2>
          <span className="muted">在下方日子選「安排任務到這天」</span>
        </div>
        <List
          tasks={open.filter((t) => {
            const p = planOf(t);
            return ["MONTH", "WEEK"].includes(p.level) && planIncludes(p, day);
          })}
          add
        />
      </section>
      <div className="week-list">
        {Array.from({ length: 7 }, (_, i) => addDays(week, i)).map((d) => (
          <section
            key={d}
            className={"day-section " + (d === day ? "is-today" : "")}
            aria-label={dayLabel(d)}
          >
            <div className="day-heading">
              <h3>{dayLabel(d)}</h3>
              <span>{d === day ? "今天" : d}</span>
              <button
                ref={(el) => {
                  toggles.current[d] = el;
                }}
                className="assign-toggle"
                aria-expanded={picking === d}
                onClick={() => (picking === d ? close(d) : setPicking(d))}
              >
                <CalendarPlus size={15} aria-hidden="true" />
                {picking === d ? "收起" : "安排任務到這天"}
              </button>
            </div>
            {picking === d && (
              <AssignPicker
                date={d}
                candidates={candidates}
                onClose={() => close(d)}
              />
            )}
            <List
              tasks={s.tasks.filter((t) => {
                const p = planOf(t);
                return (
                  t.status !== "CANCELLED" &&
                  ["DAY", "FIXED"].includes(p.level) &&
                  p.on_date === d
                );
              })}
              emptyTitle="這天還有留白"
              emptyText="用「安排任務到這天」放入已記下的任務，或"
              emptyAction={
                <button className="text-button" onClick={() => setCapture(true)}>
                  新增任務
                </button>
              }
            />
          </section>
        ))}
      </div>
    </>
  );
}
