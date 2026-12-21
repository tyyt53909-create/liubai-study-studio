import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Clock,
  PanelRight,
  Play,
  Plus,
  Repeat,
  X,
} from "lucide-react";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { addDays, fmtMin, weekStart, type Task } from "../../shared/domain";
import {
  DEFAULT_BLOCK_MINUTES,
  SCHEDULE_KIND_LABEL,
  SCHEDULE_KINDS,
  WEEKDAY_LABELS,
  clockToMinutes,
  defaultEnd,
  formatRange,
  hkMinutesNow,
  hkWeekday,
  layoutDayBlocks,
  minutesToClock,
  monthGrid,
  resizeEnd,
  scheduledMinutes,
  shiftRange,
  taskDurationMinutes,
  visibleWindow,
  weekDays,
  type ScheduleBlock,
  type ScheduleKind,
  type ScheduleTemplate,
} from "../../shared/schedule";
import { api } from "../lib/api";
import { useUI } from "../lib/context";
import { ConfirmDelete } from "./ConfirmDelete";

type View = "day" | "week" | "month";
type Draft = {
  on_date: string;
  start_minute: number;
  end_minute: number;
  title: string;
  kind: ScheduleKind;
  task_id: string | null;
  subject_id: string | null;
  notes: string;
};

const HOUR = 72;
const WEEK_HOUR = 36;
const dayLabel = (d: string) =>
  new Date(`${d}T12:00:00+08:00`).toLocaleDateString("zh-HK", {
    weekday: "short",
    month: "numeric",
    day: "numeric",
  });
const monthLabel = (d: string) =>
  new Date(`${d}T12:00:00+08:00`).toLocaleDateString("zh-HK", {
    year: "numeric",
    month: "long",
  });

function emptyDraft(date: string, start: number, task?: Task | null): Draft {
  const duration = task
    ? taskDurationMinutes(task.estimated)
    : DEFAULT_BLOCK_MINUTES;
  return {
    on_date: date,
    start_minute: start,
    end_minute: defaultEnd(start, duration),
    title: task?.title ?? "學習時段",
    kind: "STUDY",
    task_id: task?.id ?? null,
    subject_id: task?.subject_id ?? null,
    notes: "",
  };
}

function fromBlock(block: ScheduleBlock): Draft {
  return {
    on_date: block.on_date,
    start_minute: block.start_minute,
    end_minute: block.end_minute,
    title: block.title,
    kind: block.kind,
    task_id: block.task_id,
    subject_id: block.subject_id,
    notes: block.notes ?? "",
  };
}

function TimeField({
  label,
  value,
  allowMidnight,
  onChange,
}: {
  label: string;
  value: number;
  allowMidnight?: boolean;
  onChange: (minute: number) => void;
}) {
  const shown = minutesToClock(value);
  return (
    <label>
      {label}
      <input
        type="time"
        aria-label={label}
        value={shown === "24:00" ? "23:59" : shown}
        onChange={(e) => {
          const next = clockToMinutes(e.target.value);
          if (next === null) return;
          onChange(allowMidnight && next === 23 * 60 + 59 ? 1440 : next);
        }}
      />
      {allowMidnight && (
        <button
          type="button"
          className="text-button"
          onClick={() => onChange(1440)}
        >
          至 24:00
        </button>
      )}
    </label>
  );
}

function useModalEscape(open: boolean, onClose: () => void) {
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.isComposing) return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open, onClose]);
}

function BlockEditor({
  draft,
  editing,
  onClose,
  onSaved,
}: {
  draft: Draft;
  editing: ScheduleBlock | null;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const { s, busy, run, setNotice, activeTask } = useUI();
  const [form, setForm] = useState(draft);
  const titleRef = useRef<HTMLInputElement>(null);
  useModalEscape(true, onClose);
  useEffect(() => {
    titleRef.current?.focus();
    titleRef.current?.select();
  }, []);
  const task = form.task_id
    ? s.tasks.find((t) => t.id === form.task_id)
    : undefined;
  const save = (event?: FormEvent) => {
    event?.preventDefault();
    if (!form.title.trim()) return;
    const body = {
      on_date: form.on_date,
      start_minute: form.start_minute,
      end_minute: form.end_minute,
      title: form.title.trim(),
      kind: form.kind,
      task_id: form.task_id,
      subject_id: form.subject_id,
      notes: form.notes.trim() || null,
    };
    void run(
      async () => {
        if (editing) await api("/schedule/blocks/" + editing.id, "PATCH", body);
        else await api("/schedule/blocks", "POST", body);
        if (form.task_id) {
          const plan = s.plans.find((p) => p.task_id === form.task_id);
          if (!plan || plan.level === "UNSCHEDULED" || plan.level === "WEEK" || plan.level === "MONTH")
            await api("/tasks/" + form.task_id + "/plan", "PUT", {
              level: "DAY",
              on_date: form.on_date,
            });
        }
        await onSaved();
      },
      () => {
        setNotice(editing ? "時段已更新。" : "已排入時段。");
        onClose();
      },
    );
  };
  const nudge = (deltaStart: number, deltaEnd: number) => {
    if (deltaStart && !deltaEnd) {
      const next = shiftRange(form.start_minute, form.end_minute, deltaStart);
      setForm({ ...form, ...next });
      return;
    }
    const next = resizeEnd(form.start_minute, form.end_minute, deltaEnd);
    setForm({ ...form, ...next });
  };
  return (
    <div
      className="sheet-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <form
        className="sheet schedule-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="schedule-editor-heading"
        onSubmit={save}
      >
        <div className="sheet-heading">
          <div>
            <p className="muted">{dayLabel(form.on_date)}</p>
            <h2 id="schedule-editor-heading">
              {editing ? "調整時段" : "新增時段"}
            </h2>
          </div>
          <button
            type="button"
            className="icon-button"
            aria-label="關閉時段"
            onClick={onClose}
          >
            <X size={18} />
          </button>
        </div>
        <label>
          標題
          <input
            ref={titleRef}
            value={form.title}
            maxLength={200}
            onChange={(e) => setForm({ ...form, title: e.target.value })}
            required
          />
        </label>
        <div className="schedule-time-row">
          <TimeField
            label="開始"
            value={form.start_minute}
            onChange={(start_minute) =>
              setForm({
                ...form,
                start_minute,
                end_minute: Math.max(form.end_minute, start_minute + 1),
              })
            }
          />
          <TimeField
            label="結束"
            value={form.end_minute}
            allowMidnight
            onChange={(end_minute) => setForm({ ...form, end_minute })}
          />
        </div>
        <div className="schedule-nudge" role="group" aria-label="快速調整時間">
          <button type="button" className="small" onClick={() => nudge(-15, 0)}>
            提早 15 分
          </button>
          <button type="button" className="small" onClick={() => nudge(15, 0)}>
            延後 15 分
          </button>
          <button type="button" className="small" onClick={() => nudge(0, -15)}>
            −15 分
          </button>
          <button type="button" className="small" onClick={() => nudge(0, 15)}>
            ＋15 分
          </button>
          <button type="button" className="small" onClick={() => nudge(0, 30)}>
            ＋30 分
          </button>
        </div>
        <fieldset className="schedule-kinds">
          <legend>類型</legend>
          {SCHEDULE_KINDS.map((kind) => (
            <label key={kind} className="quick-chip">
              <input
                type="radio"
                name="schedule-kind"
                checked={form.kind === kind}
                onChange={() => setForm({ ...form, kind })}
              />
              {SCHEDULE_KIND_LABEL[kind]}
            </label>
          ))}
        </fieldset>
        <label>
          科目
          <select
            value={form.subject_id ?? ""}
            onChange={(e) =>
              setForm({ ...form, subject_id: e.target.value || null })
            }
          >
            <option value="">未分類</option>
            {s.subjects.map((subject) => (
              <option key={subject.id} value={subject.id}>
                {subject.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          連結任務
          <select
            value={form.task_id ?? ""}
            onChange={(e) => {
              const task_id = e.target.value || null;
              const linked = s.tasks.find((t) => t.id === task_id);
              setForm({
                ...form,
                task_id,
                title: form.title || linked?.title || "",
                subject_id: linked?.subject_id ?? form.subject_id,
                kind: linked ? "STUDY" : form.kind,
              });
            }}
          >
            <option value="">不連結任務</option>
            {s.tasks
              .filter((t) => !["COMPLETED", "CANCELLED"].includes(t.status) || t.id === form.task_id)
              .map((t) => (
                <option key={t.id} value={t.id}>
                  {t.title}
                </option>
              ))}
          </select>
        </label>
        <label>
          備註
          <textarea
            rows={2}
            maxLength={2000}
            value={form.notes}
            onChange={(e) => setForm({ ...form, notes: e.target.value })}
          />
        </label>
        {task && (
          <div className="schedule-task-exec">
            <span>
              {task.status === "COMPLETED"
                ? "此任務已完成"
                : task.status === "IN_PROGRESS"
                  ? "此任務進行中"
                  : "可從此時段開始學習"}
            </span>
            {task.status !== "COMPLETED" && task.status !== "CANCELLED" && (
              <button
                type="button"
                className="small primary"
                disabled={busy || activeTask?.id === task.id}
                onClick={() =>
                  run(() =>
                    api("/tasks/" + task.id + "/action", "POST", {
                      action: "start",
                    }),
                  )
                }
              >
                <Play size={14} /> 開始計時
              </button>
            )}
          </div>
        )}
        <div className="sheet-footer">
          {editing ? (
            <ConfirmDelete
              label="刪除此時段"
              disabled={busy}
              onConfirm={() =>
                run(
                  async () => {
                    await api("/schedule/blocks/" + editing.id, "DELETE");
                    await onSaved();
                  },
                  () => {
                    setNotice("已刪除此時段。固定作息仍保留。");
                    onClose();
                  },
                )
              }
            />
          ) : (
            <span className="hint">按 Enter 即可儲存</span>
          )}
          <button className="primary" disabled={busy || !form.title.trim()}>
            儲存時段
          </button>
        </div>
      </form>
    </div>
  );
}

function TemplateDrawer({
  date,
  onClose,
  onApplied,
}: {
  date: string;
  onClose: () => void;
  onApplied: () => Promise<void>;
}) {
  const { s, busy, run, setNotice } = useUI();
  const templates = s.schedule_templates ?? [];
  const [title, setTitle] = useState("");
  const [weekdays, setWeekdays] = useState<number[]>([1, 2, 3, 4, 5]);
  const [start, setStart] = useState(16 * 60 + 30);
  const [end, setEnd] = useState(18 * 60);
  const [kind, setKind] = useState<ScheduleKind>("FIXED");
  const [subjectId, setSubjectId] = useState("");
  useModalEscape(true, onClose);
  const toggleDay = (day: number) =>
    setWeekdays((prev) =>
      prev.includes(day) ? prev.filter((d) => d !== day) : [...prev, day].sort(),
    );
  return (
    <div
      className="sheet-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        className="sheet schedule-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="schedule-template-heading"
      >
        <div className="sheet-heading">
          <div>
            <p className="muted">上課、補習、晚飯或休息都可以先定下來</p>
            <h2 id="schedule-template-heading">固定作息／重複時段</h2>
          </div>
          <button
            type="button"
            className="icon-button"
            aria-label="關閉固定作息"
            onClick={onClose}
          >
            <X size={18} />
          </button>
        </div>
        <form
          className="schedule-template-form"
          onSubmit={(event) => {
            event.preventDefault();
            if (!title.trim() || !weekdays.length) return;
            void run(
              async () => {
                await api("/schedule/templates", "POST", {
                  title: title.trim(),
                  weekdays,
                  start_minute: start,
                  end_minute: end,
                  kind,
                  subject_id: subjectId || null,
                });
                await onApplied();
              },
              () => {
                setTitle("");
                setNotice("已記下固定作息。");
              },
            );
          }}
        >
          <label>
            名稱
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="例如：數學補習"
              required
            />
          </label>
          <div className="schedule-weekdays" role="group" aria-label="重複的星期">
            {WEEKDAY_LABELS.map((label, i) => {
              const day = i + 1;
              return (
                <button
                  key={day}
                  type="button"
                  className={"small" + (weekdays.includes(day) ? " selected" : "")}
                  aria-pressed={weekdays.includes(day)}
                  onClick={() => toggleDay(day)}
                >
                  {label}
                </button>
              );
            })}
            <button
              type="button"
              className="text-button"
              onClick={() => setWeekdays([1, 2, 3, 4, 5, 6, 7])}
            >
              每日
            </button>
          </div>
          <div className="schedule-time-row">
            <TimeField label="開始" value={start} onChange={setStart} />
            <TimeField
              label="結束"
              value={end}
              allowMidnight
              onChange={setEnd}
            />
          </div>
          <label>
            類型
            <select
              value={kind}
              onChange={(e) => setKind(e.target.value as ScheduleKind)}
            >
              {SCHEDULE_KINDS.map((item) => (
                <option key={item} value={item}>
                  {SCHEDULE_KIND_LABEL[item]}
                </option>
              ))}
            </select>
          </label>
          <label>
            科目
            <select
              value={subjectId}
              onChange={(e) => setSubjectId(e.target.value)}
            >
              <option value="">不指定</option>
              {s.subjects.map((subject) => (
                <option key={subject.id} value={subject.id}>
                  {subject.name}
                </option>
              ))}
            </select>
          </label>
          <button className="primary" disabled={busy || !title.trim() || !weekdays.length}>
            新增固定作息
          </button>
        </form>
        <ul className="schedule-template-list">
          {templates.map((template) => (
            <li key={template.id}>
              <div>
                <strong>{template.title}</strong>
                <span>
                  週{template.weekdays.map((d) => WEEKDAY_LABELS[d - 1]).join("、")}{" "}
                  {formatRange(template.start_minute, template.end_minute)} ·{" "}
                  {SCHEDULE_KIND_LABEL[template.kind]}
                  {template.active ? "" : " · 已停用"}
                </span>
              </div>
              <ConfirmDelete
                label={"刪除固定作息 " + template.title}
                disabled={busy}
                onConfirm={() =>
                  run(
                    async () => {
                      await api("/schedule/templates/" + template.id, "DELETE");
                      await onApplied();
                    },
                    () => setNotice("已刪除固定作息，已排出的日子不受影響。"),
                  )
                }
              />
            </li>
          ))}
          {!templates.length && (
            <li className="muted">還沒有固定作息。先記下每週重複的時間。</li>
          )}
        </ul>
        <div className="sheet-footer">
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              run(
                async () => {
                  await api("/schedule/templates/apply", "POST", { on_date: date });
                  await onApplied();
                },
                () => setNotice("已把固定作息套用到這一天。"),
              )
            }
          >
            套用到這天
          </button>
          <button
            type="button"
            className="primary"
            disabled={busy}
            onClick={() =>
              run(
                async () => {
                  await api("/schedule/templates/apply", "POST", {
                    week_start: weekStart(date),
                  });
                  await onApplied();
                },
                () => setNotice("已把固定作息套用到本週。"),
              )
            }
          >
            套用到本週
          </button>
        </div>
      </div>
    </div>
  );
}

function DayTimeline({
  date,
  blocks,
  now,
  today,
  fullDay,
  compact = false,
  onCreate,
  onOpen,
}: {
  date: string;
  blocks: ScheduleBlock[];
  now: number;
  today: string;
  fullDay: boolean;
  compact?: boolean;
  onCreate: (start: number) => void;
  onOpen: (block: ScheduleBlock) => void;
}) {
  const { s, busy, run } = useUI();
  const window = visibleWindow(blocks, fullDay);
  const hours = [];
  for (let m = window.start; m < window.end; m += 60) hours.push(m);
  const laid = layoutDayBlocks(blocks);
  const hour = compact ? WEEK_HOUR : HOUR;
  const height = ((window.end - window.start) / 60) * hour;
  const nowMin = hkMinutesNow(now);
  const showNow =
    date === today && nowMin >= window.start && nowMin <= window.end;
  const overlaps = laid.some((b) => b.cols > 1);
  return (
    <div className="day-timeline" data-testid="day-timeline">
      {overlaps && !compact && (
        <p className="hint schedule-overlap-note">有時段重疊，已並排顯示。</p>
      )}
      <div className="timeline-body" style={{ height }}>
        <div className="timeline-hours" aria-hidden="true">
          {hours.map((minute) => (
            <div key={minute} className="timeline-hour" style={{ height: hour }}>
              {minutesToClock(minute)}
            </div>
          ))}
        </div>
        <div className="timeline-grid">
          {hours.map((minute) => (
            <button
              key={minute}
              type="button"
              className="timeline-slot"
              style={{ height: hour }}
              aria-label={`在 ${minutesToClock(minute)} 新增時段`}
              onClick={() => onCreate(minute)}
            />
          ))}
          {laid.map((block) => {
            const top =
              ((Math.max(block.start_minute, window.start) - window.start) / 60) *
              hour;
            const bottom =
              ((Math.min(block.end_minute, window.end) - window.start) / 60) *
              hour;
            const subject = s.subjects.find((x) => x.id === block.subject_id);
            const task = block.task_id
              ? s.tasks.find((t) => t.id === block.task_id)
              : undefined;
            const width = `calc(${100 / block.cols}% - 6px)`;
            const left = `calc(${(block.col * 100) / block.cols}% + 3px)`;
            return (
              <article
                key={block.id}
                className={
                  "schedule-block kind-" +
                  block.kind.toLowerCase() +
                  (subject ? " tint-" + subject.color : "")
                }
                style={{
                  top,
                  height: Math.max(compact ? 22 : 36, bottom - top - 2),
                  width,
                  left,
                }}
              >
                <button
                  type="button"
                  className="schedule-block-main"
                  onClick={() => onOpen(block)}
                >
                  <strong>{block.title}</strong>
                  <span>
                    {formatRange(block.start_minute, block.end_minute)}
                    {subject ? ` · ${subject.name}` : ""}
                    {` · ${SCHEDULE_KIND_LABEL[block.kind]}`}
                  </span>
                </button>
                {task &&
                  !compact &&
                  task.status !== "COMPLETED" &&
                  task.status !== "CANCELLED" && (
                    <button
                      type="button"
                      className="small schedule-start"
                      disabled={busy}
                      onClick={() =>
                        run(() =>
                          api("/tasks/" + task.id + "/action", "POST", {
                            action: "start",
                          }),
                        )
                      }
                    >
                      <Play size={13} /> 開始計時
                    </button>
                  )}
                {task?.status === "COMPLETED" && (
                  <span className="schedule-done">已完成</span>
                )}
              </article>
            );
          })}
          {showNow && (
            <div
              className="now-line"
              style={{
                top: ((nowMin - window.start) / 60) * hour,
              }}
              aria-hidden="true"
            >
              <span>現在</span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export function SchedulePage() {
  const { s, day, now, busy, open, setNotice, scheduleDate } = useUI();
  const [view, setView] = useState<View>("day");
  const [cursor, setCursor] = useState(scheduleDate || day);
  const [fullDay, setFullDay] = useState(false);
  const [blocks, setBlocks] = useState<ScheduleBlock[]>(s.schedule_blocks ?? []);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [editing, setEditing] = useState<ScheduleBlock | null>(null);
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [placing, setPlacing] = useState<Task | null>(null);
  const [mobile, setMobile] = useState(
    () => typeof window !== "undefined" && window.innerWidth <= 760,
  );
  const range = useMemo(() => {
    if (view === "month") {
      const grid = monthGrid(cursor);
      return { from: grid[0], to: grid[grid.length - 1] };
    }
    if (view === "week") {
      const days = weekDays(cursor);
      return { from: days[0], to: days[6] };
    }
    return { from: cursor, to: cursor };
  }, [view, cursor]);

  const load = async () => {
    const data = await api(
      `/schedule/blocks?from=${range.from}&to=${range.to}`,
    );
    setBlocks(data.items);
  };

  useEffect(() => {
    if (scheduleDate) setCursor(scheduleDate);
  }, [scheduleDate]);

  useEffect(() => {
    const onResize = () => setMobile(window.innerWidth <= 760);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  useEffect(() => {
    load().catch(() => undefined);
  }, [range.from, range.to, s.now]);

  const dayBlocks = blocks.filter((b) => b.on_date === cursor);
  const exams = (s.exams ?? []).filter(
    (exam) => exam.status === "active" && exam.exam_date,
  );
  const unscheduled = open.filter((t) => {
    const plan = s.plans.find((p) => p.task_id === t.id);
    const todayPlan =
      plan &&
      (plan.level === "UNSCHEDULED" ||
        plan.level === "WEEK" ||
        ((plan.level === "DAY" || plan.level === "FIXED") &&
          plan.on_date === day));
    const already = (s.schedule_blocks ?? blocks).some(
      (b) => b.task_id === t.id && b.on_date === cursor,
    );
    return todayPlan && !already;
  });

  const shiftCursor = (delta: number) => {
    if (view === "month") {
      const [y, m] = cursor.split("-").map(Number);
      const next = new Date(Date.UTC(y, m - 1 + delta, 1));
      setCursor(
        `${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, "0")}-01`,
      );
      return;
    }
    setCursor(addDays(cursor, view === "week" ? delta * 7 : delta));
  };

  const openCreate = (date: string, start: number, task?: Task | null) => {
    setEditing(null);
    setDraft(emptyDraft(date, start, task ?? placing));
    setPlacing(null);
  };

  const placeTask = (task: Task) => {
    setPlacing(task);
    setDrawerOpen(true);
    setNotice(`已選「${task.title}」，請點時間軸上的空檔。`);
  };

  const onTimelineCreate = (date: string, start: number) => {
    openCreate(date, start, placing);
  };

  return (
    <div className="schedule-page">
      <div className="schedule-toolbar">
        <div className="schedule-views" role="tablist" aria-label="日程檢視">
          {(
            [
              ["day", "日"],
              ["week", "週"],
              ["month", "月"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={view === id}
              className={view === id ? "selected" : ""}
              onClick={() => setView(id)}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="schedule-nav">
          <button
            type="button"
            className="icon-button"
            aria-label="上一段"
            onClick={() => shiftCursor(-1)}
          >
            <ChevronLeft size={18} />
          </button>
          <button type="button" onClick={() => setCursor(day)}>
            今天
          </button>
          <button
            type="button"
            className="icon-button"
            aria-label="下一段"
            onClick={() => shiftCursor(1)}
          >
            <ChevronRight size={18} />
          </button>
        </div>
        <p className="schedule-cursor">
          {view === "month" ? monthLabel(cursor) : dayLabel(cursor)}
          {cursor === day ? " · 今天" : ""}
        </p>
        <div className="schedule-toolbar-actions">
          {view === "day" && (
            <button
              type="button"
              className="small"
              aria-pressed={fullDay}
              onClick={() => setFullDay((v) => !v)}
            >
              {fullDay ? "顯示學習時段" : "顯示全日"}
            </button>
          )}
          <button
            type="button"
            className="small"
            onClick={() => setTemplatesOpen(true)}
          >
            <Repeat size={15} /> 固定作息
          </button>
          <button
            type="button"
            className="small"
            aria-expanded={drawerOpen}
            onClick={() => setDrawerOpen((v) => !v)}
          >
            <PanelRight size={15} /> 待排任務
          </button>
          <button
            type="button"
            className="small primary"
            onClick={() => openCreate(cursor, 20 * 60)}
          >
            <Plus size={15} /> 新增時段
          </button>
        </div>
      </div>

      <div className={"schedule-layout" + (drawerOpen ? " with-drawer" : "")}>
        <div className="schedule-main">
          {view === "day" && (
            <DayTimeline
              date={cursor}
              blocks={dayBlocks}
              now={now}
              today={day}
              fullDay={fullDay}
              onCreate={(start) => onTimelineCreate(cursor, start)}
              onOpen={(block) => {
                setDraft(fromBlock(block));
                setEditing(block);
              }}
            />
          )}
          {view === "week" && !mobile && (
            <div className="week-grid" data-testid="week-grid">
              {weekDays(cursor).map((d) => {
                const items = blocks.filter((b) => b.on_date === d);
                const dayExams = exams.filter((exam) => exam.exam_date === d);
                return (
                  <section
                    key={d}
                    className={"week-col" + (d === day ? " is-today" : "")}
                    aria-label={dayLabel(d)}
                  >
                    <header>
                      <button type="button" onClick={() => { setCursor(d); setView("day"); }}>
                        {dayLabel(d)}
                      </button>
                      {d === day && <span>今天</span>}
                      {dayExams.map((exam) => (
                        <span key={exam.id} className="exam-mark">
                          {exam.title}
                        </span>
                      ))}
                    </header>
                    <DayTimeline
                      date={d}
                      blocks={items}
                      now={now}
                      today={day}
                      fullDay={fullDay}
                      compact
                      onCreate={(start) => onTimelineCreate(d, start)}
                      onOpen={(block) => {
                        setDraft(fromBlock(block));
                        setEditing(block);
                      }}
                    />
                  </section>
                );
              })}
            </div>
          )}
          {view === "week" && mobile && (
            <div className="week-mobile" data-testid="week-mobile">
              <div className="day-strip" role="tablist" aria-label="本週日子">
                {weekDays(cursor).map((d) => {
                  const count = blocks.filter((b) => b.on_date === d).length;
                  return (
                    <button
                      key={d}
                      type="button"
                      role="tab"
                      aria-selected={cursor === d}
                      className={cursor === d ? "selected" : ""}
                      onClick={() => setCursor(d)}
                    >
                      <span>{WEEKDAY_LABELS[hkWeekday(d) - 1]}</span>
                      <strong>{Number(d.slice(8))}</strong>
                      <i className={count ? "has-blocks" : ""} aria-hidden="true" />
                      <span className="sr-only">{count} 個時段</span>
                    </button>
                  );
                })}
              </div>
              {exams
                .filter((exam) => exam.exam_date === cursor)
                .map((exam) => (
                  <p key={exam.id} className="hint">
                    考試 · {exam.title}
                  </p>
                ))}
              <DayTimeline
                date={cursor}
                blocks={dayBlocks}
                now={now}
                today={day}
                fullDay={fullDay}
                onCreate={(start) => onTimelineCreate(cursor, start)}
                onOpen={(block) => {
                  setDraft(fromBlock(block));
                  setEditing(block);
                }}
              />
            </div>
          )}
          {view === "month" && (
            <div className="month-grid" data-testid="month-grid">
              {WEEKDAY_LABELS.map((label) => (
                <div key={label} className="month-dow">
                  {label}
                </div>
              ))}
              {monthGrid(cursor).map((d) => {
                const items = blocks.filter((b) => b.on_date === d);
                const hours = scheduledMinutes(items) / 60;
                const inMonth = d.slice(0, 7) === cursor.slice(0, 7);
                const dayExams = exams.filter((exam) => exam.exam_date === d);
                return (
                  <button
                    key={d}
                    type="button"
                    className={
                      "month-cell" +
                      (inMonth ? "" : " outside") +
                      (d === day ? " is-today" : "")
                    }
                    onClick={() => {
                      setCursor(d);
                      setView("day");
                    }}
                  >
                    <strong>{Number(d.slice(8))}</strong>
                    {items.length > 0 && (
                      <span>
                        {items.length} 段
                        {hours ? ` · ${fmtMin(hours)} 小時` : ""}
                      </span>
                    )}
                    {dayExams.length > 0 && (
                      <em>{dayExams[0].title}</em>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>
        {drawerOpen && (
          <aside className="schedule-drawer" aria-label="待排任務">
            <div className="section-heading">
              <h2>待排任務</h2>
              <button
                type="button"
                className="icon-button"
                aria-label="收起待排任務"
                onClick={() => setDrawerOpen(false)}
              >
                <X size={16} />
              </button>
            </div>
            <p className="hint">選一個任務，再點時間軸上的空檔即可排入。</p>
            {placing && (
              <p className="notice-inline">
                正在安排「{placing.title}」
                <button
                  type="button"
                  className="text-button"
                  onClick={() => setPlacing(null)}
                >
                  取消
                </button>
              </p>
            )}
            <ul>
              {unscheduled.map((task) => (
                <li key={task.id}>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => placeTask(task)}
                  >
                    <strong>{task.title}</strong>
                    <span>
                      {s.subjects.find((x) => x.id === task.subject_id)?.name ??
                        "未分類"}{" "}
                      ·{" "}
                      {task.estimated === null
                        ? "預設 45 分鐘"
                        : fmtMin(task.estimated) + " 分鐘"}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
            {!unscheduled.length && (
              <p className="muted">今天與未安排的任務都已排進時段，或尚未記下。</p>
            )}
          </aside>
        )}
      </div>

      {(draft || editing) && (
        <BlockEditor
          draft={draft ?? fromBlock(editing!)}
          editing={editing}
          onClose={() => {
            setDraft(null);
            setEditing(null);
          }}
          onSaved={load}
        />
      )}
      {templatesOpen && (
        <TemplateDrawer
          date={cursor}
          onClose={() => setTemplatesOpen(false)}
          onApplied={async () => {
            await load();
          }}
        />
      )}
    </div>
  );
}

export function TodayScheduleStrip({
  go,
}: {
  go: (page: string) => void;
}) {
  const { s, day, now, openSchedule } = useUI();
  const blocks = [...(s.schedule_blocks ?? [])]
    .filter((b) => b.on_date === day)
    .sort((a, b) => a.start_minute - b.start_minute);
  const nowMin = hkMinutesNow(now);
  const upcoming = blocks.filter((b) => b.end_minute > nowMin).slice(0, 4);
  const shown = upcoming.length ? upcoming : blocks.slice(0, 4);
  return (
    <section className="today-schedule" aria-label="今日時間表">
      <div className="section-heading">
        <h2>
          <Clock size={16} /> 今日時間表
        </h2>
        <button
          type="button"
          className="text-button"
          onClick={() => {
            openSchedule(day);
            go("schedule");
          }}
        >
          打開日程 <CalendarDays size={15} />
        </button>
      </div>
      {shown.length ? (
        <ol>
          {shown.map((block) => (
            <li key={block.id}>
              <time>{formatRange(block.start_minute, block.end_minute)}</time>
              <span>{block.title}</span>
              <small>{SCHEDULE_KIND_LABEL[block.kind]}</small>
            </li>
          ))}
        </ol>
      ) : (
        <p className="muted">今天還沒有排時段。可以到日程裡慢慢放上時間軸。</p>
      )}
    </section>
  );
}

export function taskTodayBlocks(blocks: ScheduleBlock[] | undefined, taskId: string, day: string) {
  return (blocks ?? [])
    .filter((b) => b.task_id === taskId && b.on_date === day)
    .sort((a, b) => a.start_minute - b.start_minute);
}
