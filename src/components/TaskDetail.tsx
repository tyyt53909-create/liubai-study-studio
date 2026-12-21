import {
  Check,
  ChevronDown,
  Pause,
  Pencil,
  Play,
  Square,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { Level, Subtask, Task } from "../../shared/domain";
import {
  addDays,
  bucketForSubject,
  fmtMin,
  taskActual,
  taskRemaining,
} from "../../shared/domain";
import { ConfirmDelete } from "./ConfirmDelete";

import { api } from "../lib/api";
import { useUI } from "../lib/context";
import { t as i18n } from "../lib/i18n";
import { localDateTime } from "../lib/time";
import { ExamLinks } from "./Exams";
import { Timeline } from "./History";
import { ScheduleReview } from "./Reviews";
import { SessionLog } from "./SessionLog";
import { QuickMove, NextTask } from "./Workflow";
import { checkpointOf } from "../lib/session";
export function Detail({ t }: { t: Task }) {
  const {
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
    sorted,
    setSelected,
    setCapture,
    setNotice,
    setFocus,
  } = useUI();
  const dict = i18n(s!.locale);
  const plan = s!.plans.find((p) => p.task_id === t.id)!;
  const rem = s!.reminders.find((x) => x.task_id === t.id);
  const liveRemaining = String(Math.round(taskRemaining(s!, t, now) * 10) / 10);
  const [level, setLevel] = useState<Level>(plan.level),
    [date, setDate] = useState(plan.on_date ?? day),
    [fixed, setFixed] = useState(plan.fixed_time ?? "20:00"),
    [remaining, setRemaining] = useState(liveRemaining),
    [remainingDirty, setRemainingDirty] = useState(false),
    [sub, setSub] = useState(""),
    [reminder, setReminder] = useState(
      rem ? localDateTime(new Date(rem.due_at)) : "",
    ),
    [title, setTitle] = useState(t.title),
    [note, setNote] = useState(t.note),
    [subject, setSubject] = useState(t.subject_id ?? ""),
    [topic, setTopic] = useState(t.topic_id ?? ""),
    [estimate, setEstimate] = useState(
      t.estimated === null ? "" : String(t.estimated),
    ),
    [isReview, setIsReview] = useState(t.is_review),
    [linked, setLinked] = useState(
      plan.level === "FIXED" ? !!plan.remind_at_start : true,
    ),
    [checkpoint, setCheckpoint] = useState(
      active?.task_id === t.id ? active.note || checkpointOf(s!, t.id) : checkpointOf(s!, t.id),
    );
  const remainingFocused = useRef(false);
  useEffect(() => {
    setLevel(plan.level);
    setDate(plan.on_date ?? day);
    setFixed(plan.fixed_time ?? "20:00");
    setLinked(plan.level === "FIXED" ? !!plan.remind_at_start : true);
  }, [plan.level, plan.on_date, plan.fixed_time, plan.remind_at_start]);
  useEffect(() => {
    setReminder(rem ? localDateTime(new Date(rem.due_at)) : "");
  }, [rem?.id, rem?.due_at]);
  // Follow the live countdown only while the field is untouched and not focused.
  useEffect(() => {
    if (!remainingDirty && !remainingFocused.current)
      setRemaining(liveRemaining);
  }, [liveRemaining, remainingDirty]);
  const ended = ["COMPLETED", "CANCELLED"].includes(t.status);
  const running = activeTask?.id === t.id && active?.state === "RUNNING";
  const sessionHere = activeTask?.id === t.id;
  const lastNote = checkpointOf(s!, t.id);
  const subs = s!.subtasks.filter((x) => x.task_id === t.id);
  const actionBody = (action: string) => ({
    action,
    ...(sessionHere && checkpoint.trim() ? { note: checkpoint.trim() } : {}),
  });
  return (
    <section className="editor task-detail" aria-label="任務詳情" tabIndex={-1}>
      <div className="section-heading">
        <div>
          <p className="muted">
            {s!.subjects.find((x) => x.id === t.subject_id)?.name ?? "未分類"} ·{" "}
            {dict.status[t.status]}
          </p>
          <h2>{t.title}</h2>
        </div>
        <button
          className="icon-button"
          aria-label="關閉任務詳情"
          onClick={() => setSelected(null)}
        >
          <X size={20} />
        </button>
      </div>
      {!ended && (
        <>
          <div className="session-buttons">
            <button
              className="primary"
              disabled={busy}
              onClick={() =>
                run(() =>
                  api("/tasks/" + t.id + "/action", "POST", {
                    ...actionBody(
                      activeTask?.id === t.id
                        ? active?.state === "RUNNING"
                          ? "pause"
                          : "resume"
                        : "start",
                    ),
                  }),
                )
              }
            >
              {activeTask?.id === t.id && active?.state === "RUNNING" ? (
                <Pause size={16} />
              ) : (
                <Play size={16} />
              )}{" "}
              {activeTask?.id === t.id
                ? active?.state === "RUNNING"
                  ? "暫停"
                  : "恢復"
                : t.status === "IN_PROGRESS"
                  ? "繼續學習"
                  : "開始學習"}
            </button>
            <button
              disabled={busy}
              onClick={() =>
                run(() =>
                  api("/tasks/" + t.id + "/action", "POST", actionBody("stop")),
                )
              }
            >
              <Square size={14} /> 暫時停止
            </button>
            <button
              disabled={busy}
              onClick={() =>
                run(() =>
                  api("/tasks/" + t.id + "/action", "POST", actionBody("complete")),
                )
              }
            >
              <Check size={16} /> 完成任務
            </button>
          </div>
          <p className="hint">
            暫停不計時；暫時停止會保存本次學習，下次可繼續。
          </p>
          {sessionHere && (
            <button
              className="small"
              disabled={busy}
              onClick={() => setFocus(true)}
            >
              進入專注模式
            </button>
          )}
          {lastNote && (
            <p className="checkpoint-note">上次：{lastNote}</p>
          )}
          {sessionHere && (
            <label>
              續讀備註（可選）
              <input
                maxLength={200}
                placeholder="例如：做到 P.42 Q3"
                value={checkpoint}
                onChange={(e) => setCheckpoint(e.target.value)}
              />
            </label>
          )}
          <div className="detail-quick-actions">
            <button
              disabled={busy}
              onClick={() =>
                run(
                  () =>
                    api(`/tasks/${t.id}/reminder`, "PUT", {
                      due_at: new Date(now + 30 * 60000).toISOString(),
                    }),
                  () => setNotice("已設定 30 分鐘後提醒；原指定時間保持不變。"),
                )
              }
            >
              延後 30 分鐘
            </button>
            <button
              disabled={busy}
              onClick={() =>
                run(
                  () =>
                    api(`/tasks/${t.id}/plan`, "PUT", {
                      level: plan.level === "FIXED" ? "FIXED" : "DAY",
                      on_date: addDays(day, 1),
                      fixed_time: plan.fixed_time,
                      remind_at_start: plan.remind_at_start,
                    }),
                  () => setNotice("已移到明天。"),
                )
              }
            >
              移到明天
            </button>
            <QuickMove t={t} />
          </div>
        </>
      )}
      {t.status === "COMPLETED" && (
        <>
          <NextTask t={t} />
          <details className="next-review-panel">
            <summary>安排下一次複習（可選）</summary>
            <ScheduleReview task={t} />
          </details>
        </>
      )}
      {!ended && t.subject_id && (
        <details className="next-review-panel">
          <summary>預先安排下一次複習（可選）</summary>
          <ScheduleReview task={t} compact />
        </details>
      )}
      <div className="detail-stats">
        <span>
          原先預估{" "}
          <strong>
            {t.estimated === null ? "未估時" : fmtMin(t.estimated) + " 分鐘"}
          </strong>
        </span>
        <span>
          累積實際 <strong>{fmtMin(taskActual(s!, t.id, now))} 分鐘</strong>
        </span>
        <span>
          {ended ? "與預估差額" : "尚需"}{" "}
          <strong>
            {t.estimated === null
              ? "未估時"
              : ended
                ? `${fmtMin(Math.abs(t.estimated - taskActual(s!, t.id, now)))} 分鐘${taskActual(s!, t.id, now) <= t.estimated ? "節省" : "超時"}`
                : fmtMin(taskRemaining(s!, t, now)) + " 分鐘"}
          </strong>
        </span>
      </div>
      {subs.length > 0 && (
        <div className="subtask-list">
          {subs.map((x) => (
            <SubtaskRow key={x.id} x={x} ended={ended} />
          ))}
        </div>
      )}
      {!ended && (
        <>
          <form
            className="inline-form"
            onSubmit={(e) => {
              e.preventDefault();
              run(
                () =>
                  api("/tasks/" + t.id + "/subtasks", "POST", { title: sub }),
                () => setSub(""),
              );
            }}
          >
            <input
              aria-label="新增子項"
              placeholder="加入一個子項（可選）"
              value={sub}
              onChange={(e) => setSub(e.target.value)}
            />
            <button disabled={busy || !sub.trim()}>加入</button>
          </form>
          {t.estimated !== null && (
            <>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  run(
                    () =>
                      api("/tasks/" + t.id, "PATCH", {
                        remaining: Number(remaining),
                      }),
                    () => setRemainingDirty(false),
                  );
                }}
              >
                <div className="inline-form">
                  <label>
                    剩餘估時（分鐘）
                    <input
                      type="number"
                      min="0"
                      max="1440"
                      step="0.1"
                      value={remaining}
                      onFocus={() => (remainingFocused.current = true)}
                      onBlur={() => {
                        remainingFocused.current = false;
                        if (!remainingDirty) setRemaining(liveRemaining);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Escape" && remainingDirty) {
                          e.preventDefault();
                          setRemainingDirty(false);
                          setRemaining(liveRemaining);
                        }
                      }}
                      onChange={(e) => {
                        setRemaining(e.target.value);
                        setRemainingDirty(true);
                      }}
                    />
                  </label>
                  <button disabled={busy}>更新估時</button>
                </div>
                {remainingDirty && running && (
                  <p className="hint" aria-live="polite">
                    計時進行中，目前實際剩餘 {fmtMin(Number(liveRemaining))}{" "}
                    分鐘；儲存後以你輸入的分鐘為準。按 Esc 還原。
                  </p>
                )}
              </form>
            </>
          )}
          <details open>
            <summary>
              安排與提醒 <ChevronDown size={14} />
            </summary>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                run(() =>
                  api("/tasks/" + t.id + "/plan", "PUT", {
                    level,
                    on_date: level === "UNSCHEDULED" ? null : date,
                    fixed_time: level === "FIXED" ? fixed : null,
                    remind_at_start: level === "FIXED" && linked,
                  }),
                );
              }}
            >
              <div className="form-row">
                <label>
                  安排層級
                  <select
                    value={level}
                    onChange={(e) => {
                      setLevel(e.target.value as Level);
                      if (e.target.value === "FIXED" && plan.level !== "FIXED")
                        setLinked(true);
                    }}
                  >
                    {(
                      [
                        "UNSCHEDULED",
                        "MONTH",
                        "WEEK",
                        "DAY",
                        "FIXED",
                      ] as Level[]
                    ).map((x) => (
                      <option value={x} key={x}>
                        {dict.level[x as Level]}
                      </option>
                    ))}
                  </select>
                </label>
                {level !== "UNSCHEDULED" && (
                  <label>
                    {level === "MONTH"
                      ? "選擇月份中的任一天"
                      : level === "WEEK"
                        ? "選擇該週中的任一天"
                        : "日期"}
                    <input
                      type="date"
                      required
                      value={date}
                      onChange={(e) => setDate(e.target.value)}
                    />
                  </label>
                )}
                {level === "FIXED" && (
                  <label>
                    時間
                    <input
                      type="time"
                      required
                      value={fixed}
                      onChange={(e) => setFixed(e.target.value)}
                    />
                  </label>
                )}
              </div>
              {level === "FIXED" && (
                <label className="check-label">
                  <input
                    type="checkbox"
                    checked={linked}
                    onChange={(e) => setLinked(e.target.checked)}
                  />
                  到這個時間提醒我
                </label>
              )}
              {level === "FIXED" && linked && (
                <p className="hint">
                  提醒與指定時間同步；如時間已過，儲存後會盡快提醒。
                </p>
              )}
              <div className="form-footer">
                <button
                  type="button"
                  className="text-button"
                  onClick={() =>
                    run(
                      () => planTask(t, "DAY"),
                      () => {
                        setLevel(plan.level === "FIXED" ? "FIXED" : "DAY");
                        setDate(day);
                      },
                    )
                  }
                >
                  選入今天
                </button>
                <button disabled={busy}>儲存安排</button>
              </div>
            </form>
            {!(plan.level === "FIXED" && plan.remind_at_start) && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  run(() =>
                    api("/tasks/" + t.id + "/reminder", "PUT", {
                      due_at: reminder
                        ? new Date(reminder + ":00+08:00").toISOString()
                        : null,
                    }),
                  );
                }}
              >
                <label>
                  提醒時間（香港時間，選填）
                  <input
                    type="datetime-local"
                    value={reminder}
                    onChange={(e) => setReminder(e.target.value)}
                  />
                </label>
                <div className="form-footer">
                  <span className="hint">
                    {rem?.delivered_at
                      ? "瀏覽器已確認送達"
                      : rem
                        ? rem.status === "error"
                          ? "送達失敗，等待重試"
                          : rem.status === "sending"
                            ? rem.accepted_at
                              ? "推送服務已接受，等待瀏覽器確認"
                              : "正在傳送"
                            : "等待提醒時間"
                        : "只有設定後才通知"}
                    {rem?.error && " · " + rem.error}
                  </span>
                  <button disabled={busy}>儲存提醒</button>
                </div>
              </form>
            )}
            {plan.level === "FIXED" && plan.remind_at_start && (
              <p className="hint">
                到點提醒：{plan.on_date} {plan.fixed_time}（香港時間）
                {rem?.delivered_at ? " · 已送達" : ""}
              </p>
            )}
          </details>
          <details>
            <summary>
              編輯內容 <ChevronDown size={14} />
            </summary>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                run(() =>
                  api("/tasks/" + t.id, "PATCH", {
                    title,
                    note,
                    subject_id: subject || null,
                    topic_id: topic || null,
                    estimated: estimate ? Number(estimate) : null,
                    is_review: isReview,
                    bucket: bucketForSubject(s.subjects, subject),
                  }),
                );
              }}
            >
              <label>
                名稱
                <input
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                />
              </label>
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
                    <option value="">未分類</option>
                    {s.subjects.map((x) => (
                      <option key={x.id} value={x.id}>
                        {x.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Topic
                  <select
                    disabled={!subject}
                    value={topic}
                    onChange={(e) => setTopic(e.target.value)}
                  >
                    <option value="">暫不分類</option>
                    {s.topics
                      .filter((x) => x.subject_id === subject)
                      .map((x) => (
                        <option key={x.id} value={x.id}>
                          {x.name}
                        </option>
                      ))}
                  </select>
                </label>
                <label>
                  預估分鐘
                  <input
                    type="number"
                    min="1"
                    max="1440"
                    placeholder="未估時"
                    value={estimate}
                    onChange={(e) => setEstimate(e.target.value)}
                  />
                </label>
              </div>
              {t.estimated === null && (
                <p className="hint">
                  首次補上預估時，剩餘時間會扣除已投入的實際時間。
                </p>
              )}
              <label>
                備註
                <textarea
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                />
              </label>
              <label className="check-label">
                <input
                  type="checkbox"
                  checked={isReview}
                  onChange={(e) => setIsReview(e.target.checked)}
                />
                此任務是複習，學習後自動留下紀錄
              </label>
              <button disabled={busy}>儲存內容</button>
            </form>
            <button
              className="danger text-button"
              onClick={() =>
                run(
                  () =>
                    api("/tasks/" + t.id + "/action", "POST", {
                      action: "cancel",
                    }),
                  () => setSelected(null),
                )
              }
            >
              取消此任務
            </button>
          </details>
        </>
      )}
      {ended && t.note && <p>{t.note}</p>}
      {ended && lastNote && <p className="checkpoint-note">上次：{lastNote}</p>}
      <ExamLinks t={t} />
      <SessionLog task={t} />
      <Timeline task={t} />
    </section>
  );
}

function SubtaskRow({ x, ended }: { x: Subtask; ended: boolean }) {
  const { busy, run, setNotice } = useUI();
  const [editing, setEditing] = useState(false),
    [value, setValue] = useState(x.title);
  if (editing)
    return (
      <form
        className="subtask-row editing"
        onSubmit={(e) => {
          e.preventDefault();
          if (value.trim() === x.title) return setEditing(false);
          run(
            () => api("/subtasks/" + x.id, "PATCH", { title: value }),
            () => setEditing(false),
          );
        }}
      >
        <input
          autoFocus
          required
          maxLength={200}
          aria-label="子項名稱"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              setValue(x.title);
              setEditing(false);
            }
          }}
        />
        <button className="small primary" disabled={busy || !value.trim()}>
          儲存
        </button>
        <button
          type="button"
          className="small"
          onClick={() => {
            setValue(x.title);
            setEditing(false);
          }}
        >
          取消
        </button>
      </form>
    );
  return (
    <div className="subtask-row">
      <label className="check-label">
        <input
          type="checkbox"
          checked={x.completed}
          disabled={ended || busy}
          onChange={(e) =>
            run(() =>
              api("/subtasks/" + x.id, "PATCH", {
                completed: e.target.checked,
              }),
            )
          }
        />
        <span className={x.completed ? "done" : ""}>{x.title}</span>
      </label>
      {!ended && (
        <span className="row-actions">
          <button
            type="button"
            className="icon-button"
            aria-label={"重新命名子項：" + x.title}
            title="重新命名"
            disabled={busy}
            onClick={() => {
              setValue(x.title);
              setEditing(true);
            }}
          >
            <Pencil size={15} />
          </button>
          <ConfirmDelete
            label={"刪除子項：" + x.title}
            disabled={busy}
            onConfirm={() =>
              run(
                () => api("/subtasks/" + x.id, "DELETE"),
                () => setNotice(`已刪除子項「${x.title}」。`),
              )
            }
          />
        </span>
      )}
    </div>
  );
}
