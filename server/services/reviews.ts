import type { PoolClient } from "pg";
import {
  ENGLISH_ROUTINE_KEY,
  isoDay,
  staleFirst,
  type Plan,
  type Task,
} from "../../shared/domain.ts";
import { pool } from "../db.ts";
import { Problem } from "./common.ts";

type Db = Pick<PoolClient, "query">;

export type ReviewTaskRow = Task & {
  plan: Plan;
  reminder_due_at: string | null;
};

export type StaleReviewItem = {
  subject_id: string;
  topic_id: string | null;
  last_at: string | null;
  last_review_at: string | null;
  last_session_at: string | null;
  open_review_task_id: string | null;
};

export type ReviewWorkspace = {
  due: ReviewTaskRow[];
  upcoming: ReviewTaskRow[];
  unscheduled: ReviewTaskRow[];
  stale: StaleReviewItem[];
};

const iso = (d: Date | string | null | undefined) =>
  d ? new Date(d).toISOString() : null;
const stamp = (d: Date | string | null | undefined) => iso(d) ?? "";

const later = (a: string | null, b: string | null) => {
  if (!a) return b;
  if (!b) return a;
  return a >= b ? a : b;
};

function dueRank(row: ReviewTaskRow, day: string) {
  const on = row.plan.on_date;
  if (row.plan.level === "DAY" || row.plan.level === "FIXED") {
    if (on && on < day) return 0;
    if (on === day) return 1;
  }
  return 2;
}

export async function reviewWorkspace(
  c: Db,
  subjectId?: string,
): Promise<ReviewWorkspace> {
  const day = isoDay();
  const rows = (
    await c.query(
      `SELECT t.*, p.level, p.on_date, p.fixed_time, p.remind_at_start,
              r.due_at AS reminder_due_at
         FROM tasks t
         JOIN plans p ON p.task_id=t.id
         LEFT JOIN reminders r ON r.task_id=t.id
        WHERE t.is_review
          AND t.status IN ('TODO','IN_PROGRESS')
          AND ($1::uuid IS NULL OR t.subject_id=$1)
        ORDER BY t.created_at, t.id`,
      [subjectId ?? null],
    )
  ).rows as (Task & Plan & { reminder_due_at: Date | null })[];

  const mapped: ReviewTaskRow[] = rows.map((row) => ({
    id: row.id,
    title: row.title,
    subject_id: row.subject_id,
    topic_id: row.topic_id,
    estimated: row.estimated,
    remaining: row.remaining,
    status: row.status,
    note: row.note,
    is_review: row.is_review,
    bucket: row.bucket,
    routine_date: row.routine_date,
    created_at: stamp(row.created_at),
    updated_at: iso(row.updated_at),
    completed_at: iso(row.completed_at),
    cancelled_at: iso(row.cancelled_at),
    priority_date: row.priority_date,
    plan: {
      task_id: row.id,
      level: row.level,
      on_date: row.on_date,
      fixed_time: row.fixed_time,
      remind_at_start: row.remind_at_start,
    },
    reminder_due_at: iso(row.reminder_due_at),
  }));

  const due = mapped
    .filter((t) => dueRank(t, day) < 2)
    .sort(
      (a, b) =>
        dueRank(a, day) - dueRank(b, day) ||
        (a.plan.on_date ?? "").localeCompare(b.plan.on_date ?? "") ||
        a.created_at.localeCompare(b.created_at),
    );
  const upcoming = mapped
    .filter(
      (t) =>
        t.plan.level !== "UNSCHEDULED" &&
        dueRank(t, day) === 2 &&
        (t.plan.level !== "DAY" && t.plan.level !== "FIXED"
          ? true
          : !!t.plan.on_date && t.plan.on_date > day),
    )
    .sort(
      (a, b) =>
        (a.plan.on_date ?? "").localeCompare(b.plan.on_date ?? "") ||
        a.created_at.localeCompare(b.created_at),
    );
  const unscheduled = mapped.filter((t) => t.plan.level === "UNSCHEDULED");

  return {
    due,
    upcoming,
    unscheduled,
    stale: await staleItems(c, subjectId),
  };
}

async function staleItems(c: Db, subjectId?: string): Promise<StaleReviewItem[]> {
  const subjects = (
    await c.query(
      `SELECT id, name FROM subjects WHERE ($1::uuid IS NULL OR id=$1) ORDER BY name`,
      [subjectId ?? null],
    )
  ).rows as { id: string; name: string }[];
  if (!subjects.length) return [];
  const ids = subjects.map((s) => s.id);
  const topics = (
    await c.query(
      `SELECT id, subject_id, name FROM topics WHERE subject_id=ANY($1::uuid[]) ORDER BY name`,
      [ids],
    )
  ).rows as { id: string; subject_id: string; name: string }[];

  const latest = (
    await c.query(
      `SELECT subject_id, topic_id,
              MAX(review_at) AS last_review_at,
              MAX(session_at) AS last_session_at
         FROM (
           SELECT subject_id, topic_id, reviewed_at AS review_at, NULL::timestamptz AS session_at
             FROM reviews WHERE subject_id=ANY($1::uuid[])
           UNION ALL
           SELECT t.subject_id, t.topic_id, NULL::timestamptz,
                  COALESCE(i.end_at, now())
             FROM intervals i
             JOIN sessions s ON s.id=i.session_id
             JOIN tasks t ON t.id=s.task_id
            WHERE t.subject_id=ANY($1::uuid[])
         ) x
        GROUP BY subject_id, topic_id`,
      [ids],
    )
  ).rows as {
    subject_id: string;
    topic_id: string | null;
    last_review_at: Date | null;
    last_session_at: Date | null;
  }[];

  const openReviews = (
    await c.query(
      `SELECT DISTINCT ON (subject_id, topic_id) id, subject_id, topic_id
         FROM tasks
        WHERE is_review AND status IN ('TODO','IN_PROGRESS')
          AND subject_id=ANY($1::uuid[])
        ORDER BY subject_id, topic_id, created_at DESC, id DESC`,
      [ids],
    )
  ).rows as { id: string; subject_id: string; topic_id: string | null }[];

  const lastFor = (sid: string, tid: string | null) => {
    const rows = latest.filter(
      (r) => r.subject_id === sid && r.topic_id === tid,
    );
    const last_review_at = iso(
      rows.reduce<Date | null>((m, r) => {
        if (!r.last_review_at) return m;
        const at = new Date(r.last_review_at);
        return !m || at > m ? at : m;
      }, null),
    );
    const last_session_at = iso(
      rows.reduce<Date | null>((m, r) => {
        if (!r.last_session_at) return m;
        const at = new Date(r.last_session_at);
        return !m || at > m ? at : m;
      }, null),
    );
    return {
      last_review_at,
      last_session_at,
      last_at: later(last_review_at, last_session_at),
    };
  };

  const openId = (sid: string, tid: string | null) =>
    openReviews.find((r) => r.subject_id === sid && r.topic_id === tid)?.id ??
    null;

  const items: (StaleReviewItem & {
    subject_name: string;
    topic_name: string;
  })[] = [];
  for (const subject of subjects) {
    const subjectTopics = topics.filter((t) => t.subject_id === subject.id);
    if (!subjectTopics.length) {
      const last = lastFor(subject.id, null);
      const any = latest.filter((r) => r.subject_id === subject.id);
      const last_review_at = iso(
        any.reduce<Date | null>(
          (m, r) =>
            r.last_review_at && (!m || new Date(r.last_review_at) > m)
              ? new Date(r.last_review_at)
              : m,
          null,
        ),
      );
      const last_session_at = iso(
        any.reduce<Date | null>(
          (m, r) =>
            r.last_session_at && (!m || new Date(r.last_session_at) > m)
              ? new Date(r.last_session_at)
              : m,
          null,
        ),
      );
      items.push({
        subject_id: subject.id,
        topic_id: null,
        last_review_at: last_review_at ?? last.last_review_at,
        last_session_at: last_session_at ?? last.last_session_at,
        last_at: later(
          last_review_at ?? last.last_review_at,
          last_session_at ?? last.last_session_at,
        ),
        open_review_task_id: openId(subject.id, null),
        subject_name: subject.name,
        topic_name: "",
      });
      continue;
    }
    for (const topic of subjectTopics) {
      const last = lastFor(subject.id, topic.id);
      items.push({
        subject_id: subject.id,
        topic_id: topic.id,
        ...last,
        open_review_task_id: openId(subject.id, topic.id),
        subject_name: subject.name,
        topic_name: topic.name,
      });
    }
  }
  return items.sort(staleFirst).map(({ subject_name, topic_name, ...item }) => item);
}

export async function scheduleReview(
  c: PoolClient,
  input: {
    task_id?: string;
    subject_id?: string | null;
    topic_id?: string | null;
    on_date: string | null;
    title?: string;
    remind?: boolean;
  },
) {
  let subjectId = input.subject_id ?? null;
  let topicId = input.topic_id ?? null;
  let sourceTitle = "";
  if (input.task_id) {
    const original = (
      await c.query("SELECT * FROM tasks WHERE id=$1 FOR UPDATE", [input.task_id])
    ).rows[0] as Task | undefined;
    if (!original) throw new Problem("找不到任務", 404);
    subjectId = input.subject_id ?? original.subject_id;
    topicId =
      input.topic_id === undefined ? original.topic_id : input.topic_id;
    sourceTitle = original.title;
  }
  if (!subjectId) throw new Problem("請先選擇科目，才能安排複習");
  const subject = (
    await c.query("SELECT id, name, system_key FROM subjects WHERE id=$1", [
      subjectId,
    ])
  ).rows[0] as { id: string; name: string; system_key: string | null } | undefined;
  if (!subject) throw new Problem("找不到此科目");
  if (topicId) {
    const topic = (
      await c.query("SELECT id, name FROM topics WHERE id=$1 AND subject_id=$2", [
        topicId,
        subjectId,
      ])
    ).rows[0] as { id: string; name: string } | undefined;
    if (!topic) throw new Problem("科目與 Topic 不相符，請重新選擇");
    sourceTitle = sourceTitle || topic.name;
  } else sourceTitle = sourceTitle || subject.name;

  const title = (input.title?.trim() || `複習 · ${sourceTitle}`).slice(0, 200);
  const bucket =
    subject.system_key === ENGLISH_ROUTINE_KEY ? "ENGLISH" : "FLEXIBLE";
  const created = (
    await c.query(
      "INSERT INTO tasks(title,subject_id,topic_id,estimated,remaining,note,is_review,bucket) VALUES($1,$2,$3,NULL,0,'',true,$4) RETURNING *",
      [title, subjectId, topicId, bucket],
    )
  ).rows[0] as Task;
  if (input.on_date)
    await c.query(
      "INSERT INTO plans(task_id,level,on_date,fixed_time,remind_at_start) VALUES($1,'DAY',$2,NULL,false)",
      [created.id, input.on_date],
    );
  else
    await c.query("INSERT INTO plans(task_id,level) VALUES($1,'UNSCHEDULED')", [
      created.id,
    ]);
  if (input.remind && input.on_date) {
    const due = await reminderAt(c, input.on_date);
    await c.query("INSERT INTO reminders(task_id,due_at) VALUES($1,$2)", [
      created.id,
      due,
    ]);
  }
  return created;
}

async function reminderAt(c: PoolClient, onDate: string) {
  const weekday = new Date(`${onDate}T12:00:00+08:00`).getUTCDay();
  const routine = (
    await c.query("SELECT routine FROM settings WHERE id=1")
  ).rows[0].routine as { days: { start: string }[] };
  const start = routine.days[weekday]?.start ?? "20:00";
  const planned = new Date(`${onDate}T${start}:00+08:00`);
  if (planned.getTime() > Date.now() + 60_000) return planned.toISOString();
  return new Date(Date.now() + 30 * 60_000).toISOString();
}

export async function loadWorkspace(subjectId?: string) {
  return reviewWorkspace(pool, subjectId);
}
