import { BookOpen, Plus } from "lucide-react";
import { useEffect, useState } from "react";
import type {
  ReviewTaskRow,
  ReviewWorkspace,
  Snapshot,
  StaleReviewItem,
  Task,
} from "../../shared/domain";
import {
  addDays,
  fmtMin,
  isoDay,
  weekStart,
} from "../../shared/domain";

import { api } from "../lib/api";
import { useUI } from "../lib/context";
import { humanDate, localDateTime } from "../lib/time";

const emptyWorkspace = (): ReviewWorkspace => ({
  due: [],
  upcoming: [],
  unscheduled: [],
  stale: [],
});

function lastStudiedLabel(at: string | null, day: string) {
  if (!at) return "尚未有學習或複習紀錄";
  const d = isoDay(at);
  const n = Math.round(
    (new Date(`${day}T00:00:00+08:00`).getTime() -
      new Date(`${d}T00:00:00+08:00`).getTime()) /
      86400000,
  );
  if (n <= 0) return `今天 · ${d}`;
  if (n === 1) return `昨天 · ${d}`;
  return `${n} 天前 · ${d}`;
}

function planLabel(row: ReviewTaskRow, day: string) {
  const p = row.plan;
  if (p.level === "UNSCHEDULED") return "未安排";
  if (p.level === "DAY" || p.level === "FIXED") {
    if (p.on_date && p.on_date < day) return `逾期 · ${p.on_date}`;
    if (p.on_date === day) return "今天";
    return p.on_date ?? "";
  }
  if (p.level === "WEEK") return `本週 · ${p.on_date}`;
  return p.on_date ? `${p.on_date.slice(0, 7)} 月內` : "本月";
}

export function ReviewRows({ reviews }: { reviews: Snapshot["reviews"] }) {
  const { s } = useUI();
  return reviews.length ? (
    <div className="review-list">
      {[...reviews]
        .sort((a, b) => b.reviewed_at.localeCompare(a.reviewed_at))
        .map((r) => (
          <article key={r.id} className="review-row">
            <div className="review-icon">
              <BookOpen size={18} />
            </div>
            <div>
              <strong>
                {s!.subjects.find((x) => x.id === r.subject_id)?.name}
                {r.topic_id
                  ? " · " + s!.topics.find((x) => x.id === r.topic_id)?.name
                  : ""}
              </strong>
              <p>
                {humanDate(r.reviewed_at)} ·{" "}
                {r.source === "SESSION" ? "學習自動紀錄" : "手動補記"}
              </p>
              {r.note && <p>{r.note}</p>}
            </div>
            <span>
              {r.duration === null ? "未填時長" : fmtMin(r.duration) + " 分鐘"}
            </span>
          </article>
        ))}
    </div>
  ) : (
    <p className="empty-text">
      還沒有複習紀錄。完成一次複習學習後，紀錄會留在這裡。
    </p>
  );
}

export function ManualReview({ onSaved }: { onSaved?: () => void } = {}) {
  const { s, busy, run, setNotice } = useUI();
  const [subject, setSubject] = useState(s!.subjects[0].id),
    [topic, setTopic] = useState(""),
    [when, setWhen] = useState(localDateTime()),
    [duration, setDuration] = useState(""),
    [note, setNote] = useState("");
  return (
    <details className="manual-review">
      <summary>
        <Plus size={16} /> 補記一次複習
      </summary>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          run(
            () =>
              api("/reviews", "POST", {
                subject_id: subject,
                topic_id: topic || null,
                reviewed_at: new Date(when + ":00+08:00").toISOString(),
                duration: duration ? Number(duration) : null,
                note,
              }),
            () => {
              setNote("");
              setNotice("複習紀錄已儲存");
              onSaved?.();
            },
          );
        }}
      >
        <div className="form-row">
          <label>
            科目
            <select
              value={subject}
              onChange={(e) => {
                setSubject(e.target.value);
                setTopic("");
              }}
            >
              {s!.subjects.map((x) => (
                <option value={x.id} key={x.id}>
                  {x.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Topic
            <select value={topic} onChange={(e) => setTopic(e.target.value)}>
              <option value="">未分類</option>
              {s!.topics
                .filter((x) => x.subject_id === subject)
                .map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name}
                  </option>
                ))}
            </select>
          </label>
        </div>
        <div className="form-row">
          <label>
            複習時間
            <input
              type="datetime-local"
              required
              value={when}
              onChange={(e) => setWhen(e.target.value)}
            />
          </label>
          <label>
            分鐘（可選）
            <input
              type="number"
              min="0"
              max="1440"
              value={duration}
              onChange={(e) => setDuration(e.target.value)}
            />
          </label>
        </div>
        <label>
          備註
          <input value={note} onChange={(e) => setNote(e.target.value)} />
        </label>
        <button className="primary" disabled={busy}>
          儲存複習紀錄
        </button>
      </form>
    </details>
  );
}

export function ScheduleReview({
  task,
  subjectId,
  topicId,
  compact = false,
  onScheduled,
}: {
  task?: Task;
  subjectId?: string | null;
  topicId?: string | null;
  compact?: boolean;
  onScheduled?: (created: Task) => void;
}) {
  const { s, day, busy, run, setNotice } = useUI();
  const [custom, setCustom] = useState(addDays(day, 7));
  const [remind, setRemind] = useState(false);
  const resolvedSubject = subjectId ?? task?.subject_id ?? "";
  const resolvedTopic = topicId === undefined ? (task?.topic_id ?? null) : topicId;
  if (!resolvedSubject) {
    return (
      <p className="hint">
        這個任務還沒有科目。補上科目後，就可以選擇下一次複習日期。
      </p>
    );
  }
  const schedule = (onDate: string) =>
    run(
      async () => {
        const created = (await api("/reviews/schedule", "POST", {
          task_id: task?.id,
          subject_id: resolvedSubject,
          topic_id: resolvedTopic,
          on_date: onDate,
          remind,
        })) as Task;
        onScheduled?.(created);
        return created;
      },
      () =>
        setNotice(
          remind
            ? `已安排複習，並在 ${onDate} 提醒你。`
            : `已安排複習：${onDate}。`,
        ),
    );
  return (
    <div
      className={"next-review" + (compact ? " compact" : "")}
      aria-label="自訂下一次複習"
    >
      {!compact && (
        <p className="hint">
          可選：由你決定何時再看一次。不會自動排程，也不會計連續日數。
        </p>
      )}
      <div className="move-buttons" role="group" aria-label="快速安排複習">
        {[
          [3, "3 天後"],
          [7, "7 天後"],
          [14, "14 天後"],
        ].map(([n, label]) => (
          <button
            key={n}
            type="button"
            disabled={busy}
            onClick={() => void schedule(addDays(day, Number(n)))}
          >
            {label}
          </button>
        ))}
      </div>
      <form
        className="inline-form"
        onSubmit={(e) => {
          e.preventDefault();
          void schedule(custom);
        }}
      >
        <label>
          自訂日期
          <input
            type="date"
            required
            value={custom}
            onChange={(e) => setCustom(e.target.value)}
          />
        </label>
        <label className="check-label">
          <input
            type="checkbox"
            checked={remind}
            onChange={(e) => setRemind(e.target.checked)}
          />
          到這天提醒我
        </label>
        <button disabled={busy}>安排複習</button>
      </form>
      <p className="hint">
        {s.subjects.find((x) => x.id === resolvedSubject)?.name}
        {resolvedTopic
          ? " · " + s.topics.find((x) => x.id === resolvedTopic)?.name
          : ""}
        {" · 會保留科目與課題，並記成複習任務。"}
      </p>
    </div>
  );
}

function ReviewTaskCard({
  row,
  onChanged,
}: {
  row: ReviewTaskRow;
  onChanged: () => void;
}) {
  const { s, day, busy, run, planTask, setSelected, setNotice } = useUI();
  const [weekDate, setWeekDate] = useState(day);
  const weekEnd = addDays(weekStart(day), 6);
  const subject = s.subjects.find((x) => x.id === row.subject_id);
  const topic = s.topics.find((x) => x.id === row.topic_id);
  return (
    <article className="review-task-card">
      <div className="review-task-copy">
        <p className="task-meta">
          <span>{subject?.name ?? "未分類"}</span>
          {topic && <span>／{topic.name}</span>}
          <span>{planLabel(row, day)}</span>
        </p>
        <button
          className="task-title"
          data-task-id={row.id}
          onClick={() => setSelected(row.id)}
        >
          {row.title}
        </button>
        {row.reminder_due_at && (
          <p className="muted">提醒 · {humanDate(row.reminder_due_at)}</p>
        )}
      </div>
      <div className="review-task-actions">
        <button
          type="button"
          disabled={busy}
          onClick={() =>
            run(
              () => planTask(row, "DAY", day),
              () => {
                setNotice(`已選入今天：「${row.title}」。`);
                onChanged();
              },
            )
          }
        >
          選入今天
        </button>
        <form
          className="inline-form"
          onSubmit={(e) => {
            e.preventDefault();
            run(
              () => planTask(row, "DAY", weekDate),
              () => {
                setNotice(`已安排在 ${weekDate}。`);
                onChanged();
              },
            );
          }}
        >
          <label>
            本週日期
            <input
              type="date"
              required
              min={day}
              max={weekEnd}
              value={weekDate}
              onChange={(e) => setWeekDate(e.target.value)}
            />
          </label>
          <button disabled={busy}>安排</button>
        </form>
      </div>
    </article>
  );
}

function StaleRow({
  item,
  onChanged,
}: {
  item: StaleReviewItem;
  onChanged: () => void;
}) {
  const { s, day, busy, run, setNotice, setSelected } = useUI();
  const [weekDate, setWeekDate] = useState(day);
  const weekEnd = addDays(weekStart(day), 6);
  const subject = s.subjects.find((x) => x.id === item.subject_id);
  const topic = s.topics.find((x) => x.id === item.topic_id);
  const title = topic
    ? `複習 · ${topic.name}`
    : `複習 · ${subject?.name ?? "科目"}`;
  const schedule = (onDate: string | null) =>
    run(
      async () => {
        if (item.open_review_task_id && onDate) {
          await api(`/tasks/${item.open_review_task_id}/plan`, "PUT", {
            level: "DAY",
            on_date: onDate,
          });
          return;
        }
        await api("/reviews/schedule", "POST", {
          subject_id: item.subject_id,
          topic_id: item.topic_id,
          on_date: onDate,
          title,
        });
      },
      () => {
        setNotice(
          onDate
            ? `已安排「${title}」：${onDate === day ? "今天" : onDate}。`
            : `已建立複習任務「${title}」，可稍後再安排。`,
        );
        onChanged();
      },
    );
  return (
    <article className="stale-review-row">
      <div>
        <strong>
          {subject?.name}
          {topic ? " · " + topic.name : ""}
        </strong>
        <p>{lastStudiedLabel(item.last_at, day)}</p>
        <p className="muted">
          {item.last_review_at
            ? `最近複習 ${isoDay(item.last_review_at)}`
            : "尚無複習紀錄"}
          {" · "}
          {item.last_session_at
            ? `最近學習 ${isoDay(item.last_session_at)}`
            : "尚無學習計時"}
        </p>
      </div>
      <div className="review-task-actions">
        {item.open_review_task_id && (
          <button
            type="button"
            className="text-button"
            onClick={() => setSelected(item.open_review_task_id)}
          >
            已有複習任務
          </button>
        )}
        <button
          type="button"
          disabled={busy}
          onClick={() => void schedule(day)}
        >
          選入今天
        </button>
        <form
          className="inline-form"
          onSubmit={(e) => {
            e.preventDefault();
            void schedule(weekDate);
          }}
        >
          <label>
            本週日期
            <input
              type="date"
              required
              min={day}
              max={weekEnd}
              value={weekDate}
              onChange={(e) => setWeekDate(e.target.value)}
            />
          </label>
          <button disabled={busy}>安排</button>
        </form>
        <button
          type="button"
          disabled={busy}
          onClick={() => void schedule(null)}
        >
          建立複習任務
        </button>
      </div>
    </article>
  );
}

export function ReviewsPage() {
  const { s, busy } = useUI();
  const [subject, setSubject] = useState("");
  const [data, setData] = useState<ReviewWorkspace>(emptyWorkspace);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const refresh = () => setRevision((v) => v + 1);
  useEffect(() => {
    let live = true;
    setError("");
    api("/reviews/workspace" + (subject ? "?subject=" + subject : ""))
      .then((r) => live && setData(r))
      .catch((e) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [subject, revision, s.tasks, s.reviews]);
  return (
    <div className="review-page">
      <p className="hint review-lead">
        這裡只整理你已安排的複習，以及較久沒再看過的課題。沒有自動間隔，也不判斷掌握程度。
      </p>
      <label className="review-filter">
        科目篩選
        <select
          value={subject}
          onChange={(e) => setSubject(e.target.value)}
        >
          <option value="">所有科目</option>
          {s.subjects.map((x) => (
            <option key={x.id} value={x.id}>
              {x.name}
            </option>
          ))}
        </select>
      </label>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <section aria-labelledby="review-due-heading">
        <div className="section-heading">
          <h2 id="review-due-heading">
            到期與今天 <span className="count">{data.due.length}</span>
          </h2>
        </div>
        {data.due.length ? (
          data.due.map((row) => (
            <ReviewTaskCard key={row.id} row={row} onChanged={refresh} />
          ))
        ) : (
          <p className="empty-text">今天沒有到期的複習任務。</p>
        )}
      </section>
      <section aria-labelledby="review-upcoming-heading">
        <div className="section-heading">
          <h2 id="review-upcoming-heading">
            即將到來 <span className="count">{data.upcoming.length}</span>
          </h2>
        </div>
        {data.upcoming.length ? (
          data.upcoming.map((row) => (
            <ReviewTaskCard key={row.id} row={row} onChanged={refresh} />
          ))
        ) : (
          <p className="empty-text">還沒有之後的複習安排。</p>
        )}
      </section>
      {data.unscheduled.length > 0 && (
        <section aria-labelledby="review-unscheduled-heading">
          <div className="section-heading">
            <h2 id="review-unscheduled-heading">
              未安排的複習{" "}
              <span className="count">{data.unscheduled.length}</span>
            </h2>
          </div>
          {data.unscheduled.map((row) => (
            <ReviewTaskCard key={row.id} row={row} onChanged={refresh} />
          ))}
        </section>
      )}
      <section aria-labelledby="review-stale-heading">
        <div className="section-heading">
          <h2 id="review-stale-heading">耐未溫過嘅課題</h2>
        </div>
        <p className="hint">
          依最近一次複習紀錄或實際學習時間排列，最久未看的在前。這只是時間紀錄，不代表掌握程度。
        </p>
        {data.stale.length ? (
          data.stale.map((item) => (
            <StaleRow
              key={item.subject_id + ":" + (item.topic_id ?? "subject")}
              item={item}
              onChanged={refresh}
            />
          ))
        ) : (
          <p className="empty-text">還沒有可列出的課題。</p>
        )}
      </section>
      <ManualReview onSaved={refresh} />
      <p className="hint" aria-live="polite">
        {busy ? "正在儲存…" : ""}
      </p>
    </div>
  );
}
