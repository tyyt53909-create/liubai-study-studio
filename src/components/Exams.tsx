import { ArrowLeft, ArrowRight, ChevronDown, GraduationCap, Plus, X } from "lucide-react";
import { useEffect, useState } from "react";
import type { Exam, ExamDetail, Snapshot, Task } from "../../shared/domain";
import {
  dayStart,
  fmtMin,
  intervalSeconds,
  isoDay,
  taskRemaining,
} from "../../shared/domain";
import { api } from "../lib/api";
import { useUI } from "../lib/context";
import { TaskCard } from "./Tasks";

const ended = (t: Task) => ["COMPLETED", "CANCELLED"].includes(t.status);
const daysBetween = (from: string, to: string) =>
  Math.round((dayStart(to) - dayStart(from)) / 86400000);

export function examDateLabel(date: string | null, day: string) {
  if (!date) return "未定日期";
  const n = daysBetween(day, date);
  if (n === 0) return "今天";
  if (n < 0) return `已結束 · ${date}`;
  return `${n === 1 ? "明天" : `${n} 天後`} · ${date}`;
}

function lastStudied(at: string | null, day: string) {
  if (!at) return "尚未有學習紀錄";
  const d = isoDay(at),
    n = daysBetween(d, day);
  return n <= 0 ? `今天 · ${d}` : n === 1 ? `昨天 · ${d}` : `${n} 天前 · ${d}`;
}

const duration = (min: number) =>
  min >= 60
    ? `${Math.floor(min / 60)} 小時${Math.round(min % 60) ? ` ${Math.round(min % 60)} 分鐘` : ""}`
    : `${fmtMin(min)} 分鐘`;

function progress(s: Snapshot, exam: Exam, now: number) {
  const linked = new Set(exam.task_ids);
  const open = s.tasks.filter((t) => linked.has(t.id) && !ended(t));
  const sessions = new Set(
    s.sessions.filter((x) => linked.has(x.task_id)).map((x) => x.id),
  );
  const live = s.intervals
    .filter((i) => sessions.has(i.session_id))
    .reduce((n, i) => n + intervalSeconds(i, now) / 60, 0);
  return {
    open,
    remaining: open
      .filter((t) => t.estimated !== null)
      .reduce((n, t) => n + taskRemaining(s, t, now), 0),
    unestimated: open.filter((t) => t.estimated === null).length,
    logged: exam.logged + live,
  };
}

function ExamSummary({ exam }: { exam: Exam }) {
  const { s, now } = useUI();
  const p = progress(s, exam, now);
  return (
    <p className="exam-summary">
      <span>
        已完成 {exam.done_count} / {exam.task_count} 項
      </span>
      {p.open.length > 0 && (
        <span>
          尚需 {duration(p.remaining)}
          {p.unestimated > 0 && `（${p.unestimated} 項未估時）`}
        </span>
      )}
      <span>已投入 {duration(p.logged)}</span>
    </p>
  );
}

function SubjectBadge({ id }: { id: string | null }) {
  const { s } = useUI();
  const subject = s.subjects.find((x) => x.id === id);
  if (!subject) return null;
  return (
    <span className="exam-subject">
      <span className={"subject-dot " + subject.color} />
      {subject.name}
    </span>
  );
}

type ExamFields = {
  title: string;
  exam_date: string | null;
  subject_id: string | null;
  note: string | null;
};
function ExamForm({
  initial,
  label,
  submit,
  cancel,
}: {
  initial?: ExamFields;
  label: string;
  submit: (v: ExamFields) => void;
  cancel: () => void;
}) {
  const { s, busy } = useUI();
  const [title, setTitle] = useState(initial?.title ?? ""),
    [date, setDate] = useState(initial?.exam_date ?? ""),
    [subject, setSubject] = useState(initial?.subject_id ?? ""),
    [note, setNote] = useState(initial?.note ?? "");
  return (
    <form
      className="editor exam-form"
      aria-label={label}
      onSubmit={(e) => {
        e.preventDefault();
        submit({
          title,
          exam_date: date || null,
          subject_id: subject || null,
          note: note.trim() || null,
        });
      }}
    >
      <label>
        考試名稱
        <input
          autoFocus
          required
          maxLength={200}
          placeholder="例如：中文卷一、Bio 模擬試"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
      </label>
      <div className="form-row">
        <label>
          考試日期（可留空）
          <input
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
          />
        </label>
        <label>
          科目（可留空）
          <select value={subject} onChange={(e) => setSubject(e.target.value)}>
            <option value="">跨科目</option>
            {s.subjects.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label>
        備註（可留空）
        <textarea
          maxLength={2000}
          placeholder="例如：範圍、試卷結構"
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      </label>
      <div className="form-footer">
        <button type="button" className="text-button" onClick={cancel}>
          取消
        </button>
        <button className="primary" disabled={busy || !title.trim()}>
          {label}
        </button>
      </div>
    </form>
  );
}

function ExamCard({ exam, open }: { exam: Exam; open: () => void }) {
  const { day } = useUI();
  return (
    <article className="exam-card">
      <div className="exam-copy">
        <p className="task-meta">
          <span>{examDateLabel(exam.exam_date, day)}</span>
          <SubjectBadge id={exam.subject_id} />
        </p>
        <button className="task-title" onClick={open}>
          {exam.title}
        </button>
        <ExamSummary exam={exam} />
      </div>
      <button className="small" onClick={open} aria-label={"打開 " + exam.title}>
        打開 <ArrowRight size={14} />
      </button>
    </article>
  );
}

function upcomingFirst(day: string) {
  const rank = (e: Exam) =>
    !e.exam_date ? 1 : e.exam_date >= day ? 0 : 2;
  return (a: Exam, b: Exam) =>
    rank(a) - rank(b) ||
    (rank(a) === 2
      ? b.exam_date!.localeCompare(a.exam_date!)
      : (a.exam_date ?? "").localeCompare(b.exam_date ?? "")) ||
    a.created_at.localeCompare(b.created_at);
}

export function ExamsPage({
  examId,
  setExamId,
}: {
  examId: string | null;
  setExamId: (id: string | null) => void;
}) {
  const { s, day, busy, run, setNotice } = useUI();
  const [adding, setAdding] = useState(false);
  if (examId) return <ExamView key={examId} id={examId} close={() => setExamId(null)} />;
  const exams = s.exams ?? [];
  const active = exams.filter((e) => e.status === "active").sort(upcomingFirst(day));
  const archived = exams
    .filter((e) => e.status === "archived")
    .sort((a, b) => b.updated_at.localeCompare(a.updated_at));
  return (
    <div className="exam-page">
      <div className="section-heading">
        <h2>
          準備中的考試 <span className="count">{active.length}</span>
        </h2>
        {!adding && (
          <button onClick={() => setAdding(true)}>
            <Plus size={16} /> 新增考試
          </button>
        )}
      </div>
      {adding && (
        <ExamForm
          label="建立考試"
          cancel={() => setAdding(false)}
          submit={(v) => {
            let created = "";
            run(
              async () => {
                created = (await api("/exams", "POST", v)).id;
              },
              () => {
                setAdding(false);
                setExamId(created);
                setNotice("考試已建立。可以把現有任務加進來。");
              },
            );
          }}
        />
      )}
      {active.length ? (
        <div className="task-list">
          {active.map((e) => (
            <ExamCard key={e.id} exam={e} open={() => setExamId(e.id)} />
          ))}
        </div>
      ) : (
        !adding && (
          <div className="empty">
            <GraduationCap size={26} />
            <h3>暫時沒有準備中的考試</h3>
            <p>建立一個考試，把相關的現有任務放在一起看。</p>
            <button className="text-button" onClick={() => setAdding(true)}>
              新增考試 <ArrowRight size={15} />
            </button>
          </div>
        )
      )}
      {archived.length > 0 && (
        <details className="exam-archived">
          <summary>
            已封存的考試 <span className="count">{archived.length}</span>
            <ChevronDown size={14} />
          </summary>
          {archived.map((e) => (
            <div className="inbox-row" key={e.id}>
              <button onClick={() => setExamId(e.id)}>
                {e.title}
                <span>
                  {e.exam_date ?? "未定日期"} · 已完成 {e.done_count} /{" "}
                  {e.task_count} 項
                </span>
              </button>
              <button
                className="small"
                disabled={busy}
                onClick={() =>
                  run(
                    () => api("/exams/" + e.id, "PATCH", { status: "active" }),
                    () => setNotice(`「${e.title}」已恢復。`),
                  )
                }
              >
                恢復
              </button>
            </div>
          ))}
        </details>
      )}
    </div>
  );
}

function ExamView({ id, close }: { id: string; close: () => void }) {
  const { s, day, busy, run, sorted, setSelected, setNotice } = useUI();
  const [detail, setDetail] = useState<ExamDetail | null>(null),
    [loadError, setLoadError] = useState(""),
    [editing, setEditing] = useState(false),
    [confirmDelete, setConfirmDelete] = useState(false);
  useEffect(() => {
    let live = true;
    api("/exams/" + id)
      .then((d) => {
        if (!live) return;
        setDetail(d);
        setLoadError("");
      })
      .catch((e) => {
        if (!live) return;
        if (!(s.exams ?? []).some((x) => x.id === id)) {
          setNotice("找不到此考試，可能已刪除。");
          close();
        } else setLoadError(e.message);
      });
    return () => {
      live = false;
    };
  }, [id, s]);
  const exam = (s.exams ?? []).find((x) => x.id === id) ?? detail?.exam;
  if (!exam)
    return <p className="muted">{loadError || "正在整理這個考試…"}</p>;
  const linked = new Set(exam.task_ids);
  const open = s.tasks.filter((t) => linked.has(t.id) && !ended(t));
  const finished = (detail?.tasks ?? []).filter(
    (t) => linked.has(t.id) && ended(t),
  );
  const unlink = (t: Task) =>
    run(
      () => api(`/exams/${id}/tasks/${t.id}`, "DELETE"),
      () => setNotice(`已把「${t.title}」移出此考試；任務本身保留。`),
    );
  return (
    <div className="exam-page">
      <button className="text-button exam-back" onClick={close}>
        <ArrowLeft size={15} /> 所有考試
      </button>
      {editing ? (
        <ExamForm
          label="儲存考試"
          initial={exam}
          cancel={() => setEditing(false)}
          submit={(v) =>
            run(
              () => api("/exams/" + id, "PATCH", v),
              () => setEditing(false),
            )
          }
        />
      ) : (
        <section className="exam-header" aria-label="考試資料">
          <p className="task-meta">
            <span>{examDateLabel(exam.exam_date, day)}</span>
            <SubjectBadge id={exam.subject_id} />
            {exam.status === "archived" && <span className="status">已封存</span>}
          </p>
          <h2>{exam.title}</h2>
          {exam.note && <p className="exam-note">{exam.note}</p>}
          <ExamSummary exam={exam} />
          <div className="move-buttons">
            <button className="small" onClick={() => setEditing(true)}>
              編輯
            </button>
            <button
              className="small"
              disabled={busy}
              onClick={() =>
                run(
                  () =>
                    api("/exams/" + id, "PATCH", {
                      status: exam.status === "active" ? "archived" : "active",
                    }),
                  () =>
                    setNotice(
                      exam.status === "active"
                        ? "考試已封存；關聯任務保持不變。"
                        : "考試已恢復。",
                    ),
                )
              }
            >
              {exam.status === "active" ? "封存" : "恢復"}
            </button>
            {confirmDelete ? (
              <span className="exam-confirm" role="group" aria-label="確認刪除考試">
                <span>只刪除考試，任務會保留。</span>
                <button
                  className="small danger"
                  disabled={busy}
                  onClick={() =>
                    run(
                      () => api("/exams/" + id, "DELETE"),
                      () => {
                        setNotice(`已刪除考試「${exam.title}」；任務保留在任務池。`);
                        close();
                      },
                    )
                  }
                >
                  確定刪除
                </button>
                <button className="small" onClick={() => setConfirmDelete(false)}>
                  保留
                </button>
              </span>
            ) : (
              <button
                className="small text-button danger"
                onClick={() => setConfirmDelete(true)}
              >
                刪除考試
              </button>
            )}
          </div>
        </section>
      )}
      {loadError && <p role="alert">{loadError}</p>}
      <Coverage detail={detail} />
      <section aria-label="關聯任務">
        <div className="section-heading">
          <h3>
            關聯任務 <span className="count">{open.length}</span>
          </h3>
        </div>
        {open.length ? (
          <div className="task-list">
            {sorted(open).map((t) => (
              <TaskCard
                key={t.id}
                t={t}
                extra={
                  <>
                    <button className="small" onClick={() => setSelected(t.id)}>
                      詳情
                    </button>
                    <button
                      className="small text-button"
                      disabled={busy}
                      aria-label={`把 ${t.title} 移出此考試`}
                      onClick={() => unlink(t)}
                    >
                      移出
                    </button>
                  </>
                }
              />
            ))}
          </div>
        ) : (
          <p className="empty-text">
            {exam.task_ids.length
              ? "關聯任務都已完成。"
              : "還沒有關聯任務。可以從下面加入現有任務，或直接新增。"}
          </p>
        )}
        {finished.length > 0 && (
          <details className="exam-finished">
            <summary>
              已完成／已取消 <span className="count">{finished.length}</span>
              <ChevronDown size={14} />
            </summary>
            {finished.map((t) => (
              <div className="inbox-row" key={t.id}>
                <button onClick={() => setSelected(t.id)}>
                  <strong className={t.status === "COMPLETED" ? "" : "done"}>
                    {t.title}
                  </strong>
                  <span>
                    {s.subjects.find((x) => x.id === t.subject_id)?.name ?? "未分類"} ·{" "}
                    {t.status === "COMPLETED"
                      ? `已完成${t.completed_at ? " " + isoDay(t.completed_at) : ""}`
                      : "已取消"}{" "}
                    · 實際 {fmtMin(detail?.totals[t.id] ?? 0)} 分鐘
                  </span>
                </button>
                <button
                  className="small text-button"
                  disabled={busy}
                  aria-label={`把 ${t.title} 移出此考試`}
                  onClick={() => unlink(t)}
                >
                  移出
                </button>
              </div>
            ))}
          </details>
        )}
      </section>
      <div className="exam-add">
        <PickTask exam={exam} />
        <CaptureForExam exam={exam} />
      </div>
    </div>
  );
}

function Coverage({ detail }: { detail: ExamDetail | null }) {
  const { s, day } = useUI();
  if (!detail) return null;
  const name = (id: string) => s.subjects.find((x) => x.id === id);
  return (
    <section className="exam-coverage" aria-label="科目／課題上次複習一覽">
      <div className="section-heading">
        <h3>科目／課題上次複習一覽</h3>
      </div>
      {detail.coverage.length ? (
        <>
          <p className="hint">
            根據學習計時與複習紀錄，只顯示上次接觸的日子，不代表掌握程度。
          </p>
          {detail.coverage.map((c) => (
            <div className="topic-list" key={c.subject_id}>
              <div className="coverage-subject">
                <strong>
                  <span className={"subject-dot " + (name(c.subject_id)?.color ?? "blue")} />
                  {name(c.subject_id)?.name ?? "科目"}
                </strong>
                <span>
                  {lastStudied(c.last_at, day)}
                  {c.open_count > 0 && ` · 待做 ${c.open_count} 項`}
                </span>
              </div>
              {c.topics.map((x) => (
                <div className="coverage-topic" key={x.topic_id}>
                  <strong>{s.topics.find((t) => t.id === x.topic_id)?.name ?? "Topic"}</strong>
                  <span>
                    {lastStudied(x.last_at, day)}
                    {x.open_count > 0 && ` · 待做 ${x.open_count} 項`}
                  </span>
                </div>
              ))}
            </div>
          ))}
        </>
      ) : (
        <p className="empty-text">
          為考試選擇科目，或加入已分類的任務後，這裡會列出各課題上次學習的日子。
        </p>
      )}
    </section>
  );
}

function PickTask({ exam }: { exam: Exam }) {
  const { s, busy, run, open, setNotice } = useUI();
  const [query, setQuery] = useState("");
  const linked = new Set(exam.task_ids);
  const candidates = open
    .filter((t) => !linked.has(t.id))
    .filter((t) => t.title.toLowerCase().includes(query.trim().toLowerCase()))
    .sort(
      (a, b) =>
        Number(b.subject_id === exam.subject_id) -
          Number(a.subject_id === exam.subject_id) ||
        b.created_at.localeCompare(a.created_at),
    );
  const shown = candidates.slice(0, 6);
  return (
    <section className="exam-pick" aria-label="加入現有任務">
      <h3>加入現有任務</h3>
      <input
        type="search"
        aria-label="搜尋未完成任務"
        placeholder="搜尋未完成任務…"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      {shown.map((t) => (
        <div className="inbox-row" key={t.id}>
          <div className="pick-copy">
            {t.title}
            <span>
              {s.subjects.find((x) => x.id === t.subject_id)?.name ?? "未分類"} ·{" "}
              {t.estimated === null ? "未估時" : fmtMin(t.remaining) + " 分鐘"}
            </span>
          </div>
          <button
            className="small"
            disabled={busy}
            aria-label={`把 ${t.title} 加入此考試`}
            onClick={() =>
              run(
                () => api(`/exams/${exam.id}/tasks`, "POST", { task_id: t.id }),
                () => setNotice(`已把「${t.title}」加入此考試。`),
              )
            }
          >
            <Plus size={14} /> 加入
          </button>
        </div>
      ))}
      {!shown.length && (
        <p className="empty-text">
          {query ? "找不到符合的未完成任務。" : "所有未完成任務都已在這個考試內。"}
        </p>
      )}
      {candidates.length > shown.length && (
        <p className="hint">還有 {candidates.length - shown.length} 項，輸入關鍵字縮窄範圍。</p>
      )}
    </section>
  );
}

function CaptureForExam({ exam }: { exam: Exam }) {
  const { s, busy, run, setNotice } = useUI();
  const [title, setTitle] = useState(""),
    [subject, setSubject] = useState(exam.subject_id ?? ""),
    [estimate, setEstimate] = useState("");
  return (
    <section className="exam-capture" aria-label="在此考試新增任務">
      <h3>在此考試新增任務</h3>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const name = title.trim();
          run(
            () =>
              api(`/exams/${exam.id}/tasks`, "POST", {
                title: name,
                subject_id: subject || null,
                estimated: estimate ? Number(estimate) : null,
                bucket:
                  s.subjects.find((x) => x.id === subject)?.name === "English"
                    ? "ENGLISH"
                    : "FLEXIBLE",
              }),
            () => {
              setTitle("");
              setEstimate("");
              setNotice(`「${name}」已存到未安排，並加入此考試。`);
            },
          );
        }}
      >
        <label>
          要做什麼？
          <input
            required
            maxLength={200}
            placeholder="例如：做 2019 卷一"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
        </label>
        <div className="form-row">
          <label>
            科目
            <select value={subject} onChange={(e) => setSubject(e.target.value)}>
              <option value="">未分類</option>
              {s.subjects.map((x) => (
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
        <div className="form-footer">
          <span>會成為一般任務，存到未安排。</span>
          <button className="primary" disabled={busy || !title.trim()}>
            新增並加入
          </button>
        </div>
      </form>
    </section>
  );
}

export function ExamLinks({ t }: { t: Task }) {
  const { s, day, busy, run, openExam } = useUI();
  const exams = s.exams ?? [];
  const mine = exams.filter((e) => e.task_ids.includes(t.id));
  const available = exams.filter(
    (e) => e.status === "active" && !e.task_ids.includes(t.id),
  );
  const [choice, setChoice] = useState("");
  if (!mine.length && !available.length) return null;
  return (
    <details className="exam-links">
      <summary>
        考試{mine.length ? `（${mine.map((e) => e.title).join("、")}）` : ""}
        <ChevronDown size={14} />
      </summary>
      {mine.map((e) => (
        <div className="inbox-row" key={e.id}>
          <button onClick={() => openExam(e.id)}>
            {e.title}
            <span>{examDateLabel(e.exam_date, day)}</span>
          </button>
          <button
            className="small text-button"
            disabled={busy}
            aria-label={`把此任務移出 ${e.title}`}
            onClick={() => run(() => api(`/exams/${e.id}/tasks/${t.id}`, "DELETE"))}
          >
            <X size={14} /> 移出
          </button>
        </div>
      ))}
      {available.length > 0 && (
        <form
          className="inline-form"
          onSubmit={(e) => {
            e.preventDefault();
            run(
              () => api(`/exams/${choice}/tasks`, "POST", { task_id: t.id }),
              () => setChoice(""),
            );
          }}
        >
          <label>
            加入考試
            <select required value={choice} onChange={(e) => setChoice(e.target.value)}>
              <option value="">選擇考試</option>
              {available.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.title}
                </option>
              ))}
            </select>
          </label>
          <button disabled={busy || !choice}>加入</button>
        </form>
      )}
    </details>
  );
}
