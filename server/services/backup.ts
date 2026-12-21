import type { PoolClient } from "pg";
import { z } from "zod";
import { BACKUP_VERSION } from "../../shared/ownership.ts";
import { clock, date, id, Problem } from "./common.ts";

const instant = z
  .string()
  .min(1)
  .refine((value) => !Number.isNaN(Date.parse(value)), "時間格式不正確");
const text = (max: number) => z.string().max(max);
const nullableText = (max: number) => z.string().max(max).nullable();
const planJson = z
  .union([z.record(z.string(), z.unknown()), z.null()])
  .optional()
  .default(null);

const subjectRow = z.object({
  id,
  name: text(200).min(1),
  color: text(40).min(1),
  system_key: nullableText(40).optional().default(null),
});
const topicRow = z.object({
  id,
  subject_id: id,
  name: text(200).min(1),
});
const examRow = z.object({
  id,
  title: text(200).min(1),
  exam_date: date.nullable(),
  subject_id: id.nullable(),
  note: nullableText(2000),
  status: z.enum(["active", "archived"]),
  created_at: instant,
  updated_at: instant,
});
const examTaskRow = z.object({
  exam_id: id,
  task_id: id,
  created_at: instant,
});
const taskRow = z.object({
  id,
  title: text(200).min(1),
  subject_id: id.nullable(),
  topic_id: id.nullable(),
  estimated: z.number().positive().max(1440).nullable(),
  remaining: z.number().min(0).max(1440),
  status: z.enum(["TODO", "IN_PROGRESS", "COMPLETED", "CANCELLED"]),
  note: text(2000),
  is_review: z.boolean(),
  bucket: z.enum(["ENGLISH", "FLEXIBLE"]),
  routine_date: date.nullable(),
  created_at: instant,
  updated_at: instant.nullable().optional().default(null),
  completed_at: instant.nullable().optional().default(null),
  cancelled_at: instant.nullable().optional().default(null),
  priority_date: date.nullable().optional().default(null),
});
const planRow = z.object({
  task_id: id,
  level: z.enum(["UNSCHEDULED", "MONTH", "WEEK", "DAY", "FIXED"]),
  on_date: date.nullable(),
  fixed_time: clock.nullable(),
  remind_at_start: z.boolean().optional().default(false),
});
const subtaskRow = z.object({
  id,
  task_id: id,
  title: text(200).min(1),
  completed: z.boolean(),
  position: z.coerce.number().int().positive().optional(),
});
const sessionRow = z.object({
  id,
  task_id: id,
  state: z.enum(["RUNNING", "PAUSED", "STOPPED", "COMPLETED"]),
  started_at: instant,
  ended_at: instant.nullable(),
  note: text(200).optional().default(""),
  source: z.enum(["TIMER", "MANUAL"]).optional().default("TIMER"),
});
const intervalRow = z.object({
  id,
  session_id: id,
  start_at: instant,
  end_at: instant.nullable(),
});
const reviewRow = z.object({
  id,
  subject_id: id,
  topic_id: id.nullable(),
  session_id: id.nullable(),
  reviewed_at: instant,
  duration: z.number().min(0).nullable(),
  source: z.enum(["SESSION", "MANUAL"]),
  note: text(2000),
});
const reminderRow = z.object({
  id,
  task_id: id,
  due_at: instant,
  delivered_at: instant.nullable().optional().default(null),
  error: nullableText(2000).optional().default(null),
  status: z
    .enum(["pending", "sending", "delivered", "error"])
    .optional()
    .default("pending"),
  accepted_at: instant.nullable().optional().default(null),
  attempts: z.coerce.number().int().min(0).optional().default(0),
  source: z.enum(["manual", "fixed"]).optional().default("manual"),
});
const eventRow = z.object({
  id,
  task_id: id,
  kind: z.enum([
    "CREATED",
    "PLAN_CHANGED",
    "SESSION_STARTED",
    "SESSION_PAUSED",
    "SESSION_RESUMED",
    "SESSION_STOPPED",
    "COMPLETED",
    "CANCELLED",
  ]),
  occurred_at: instant,
  session_id: id.nullable().optional().default(null),
  before_plan: planJson,
  after_plan: planJson,
});
const settingsRow = z.object({
  routine: z.object({
    days: z
      .array(
        z.object({
          english: z.number().min(0).max(1440),
          flexible: z.number().min(0).max(1440),
          start: clock,
        }),
      )
      .length(7),
  }),
  locale: z.enum(["zh-Hant", "en"]),
});
const scheduleKind = z.enum(["STUDY", "FIXED", "BREAK", "OTHER"]);
const scheduleTemplateRow = z.object({
  id,
  title: text(200).min(1),
  weekdays: z.array(z.coerce.number().int().min(1).max(7)).min(1).max(7),
  start_minute: z.coerce.number().int().min(0).max(1439),
  end_minute: z.coerce.number().int().min(1).max(1440),
  kind: scheduleKind,
  subject_id: id.nullable(),
  notes: nullableText(2000),
  active: z.boolean(),
  created_at: instant,
  updated_at: instant,
});
const scheduleBlockRow = z.object({
  id,
  on_date: date,
  start_minute: z.coerce.number().int().min(0).max(1439),
  end_minute: z.coerce.number().int().min(1).max(1440),
  title: text(200).min(1),
  kind: scheduleKind,
  task_id: id.nullable(),
  subject_id: id.nullable(),
  notes: nullableText(2000),
  template_id: id.nullable(),
  created_at: instant,
  updated_at: instant,
});

export const backupSchema = z.object({
  version: z.literal(BACKUP_VERSION),
  exported_at: instant,
  subjects: z.array(subjectRow).max(500),
  topics: z.array(topicRow).max(5000),
  exams: z.array(examRow).max(500),
  exam_tasks: z.array(examTaskRow).max(20000).optional(),
  exam_topics: z.array(examTaskRow).max(20000).optional(),
  tasks: z.array(taskRow).max(20000),
  plans: z.array(planRow).max(20000).optional().default([]),
  subtasks: z.array(subtaskRow).max(50000),
  sessions: z.array(sessionRow).max(50000),
  intervals: z.array(intervalRow).max(100000).optional().default([]),
  reviews: z.array(reviewRow).max(50000),
  reminders: z.array(reminderRow).max(20000).optional().default([]),
  task_events: z.array(eventRow).max(200000).optional().default([]),
  schedule_templates: z.array(scheduleTemplateRow).max(2000).optional().default([]),
  schedule_blocks: z.array(scheduleBlockRow).max(50000).optional().default([]),
  settings: settingsRow,
});

export type BackupSnapshot = z.infer<typeof backupSchema>;

const STUDY_TABLES = [
  "subjects",
  "topics",
  "exams",
  "exam_tasks",
  "tasks",
  "plans",
  "subtasks",
  "sessions",
  "intervals",
  "reviews",
  "reminders",
  "task_events",
  "schedule_templates",
  "schedule_blocks",
] as const;

function serialize(row: Record<string, unknown>) {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(row)) {
    if (value instanceof Date) out[key] = value.toISOString();
    else if (key === "position" && typeof value === "string")
      out[key] = Number(value);
    else out[key] = value;
  }
  return out;
}

async function rows(c: PoolClient, sql: string) {
  return (await c.query(sql)).rows.map((row) =>
    serialize(row as Record<string, unknown>),
  );
}

export async function exportBackup(c: PoolClient) {
  const settings = (
    await c.query("SELECT routine, locale FROM settings WHERE id=1")
  ).rows[0];
  const examTasks = await rows(
    c,
    "SELECT exam_id, task_id, created_at FROM exam_tasks ORDER BY exam_id, task_id",
  );
  return {
    version: BACKUP_VERSION,
    exported_at: new Date().toISOString(),
    subjects: await rows(
      c,
      "SELECT id, name, color, system_key FROM subjects ORDER BY name, id",
    ),
    topics: await rows(
      c,
      "SELECT id, subject_id, name FROM topics ORDER BY name, id",
    ),
    exams: await rows(
      c,
      "SELECT id, title, exam_date, subject_id, note, status, created_at, updated_at FROM exams ORDER BY created_at, id",
    ),
    exam_tasks: examTasks,
    exam_topics: examTasks,
    tasks: await rows(
      c,
      `SELECT id, title, subject_id, topic_id, estimated, remaining, status, note, is_review, bucket, routine_date, created_at, updated_at, completed_at, cancelled_at, priority_date FROM tasks ORDER BY created_at, id`,
    ),
    plans: await rows(
      c,
      "SELECT task_id, level, on_date, fixed_time, remind_at_start FROM plans ORDER BY task_id",
    ),
    subtasks: await rows(
      c,
      "SELECT id, task_id, title, completed, position FROM subtasks ORDER BY position, id",
    ),
    sessions: await rows(
      c,
      "SELECT id, task_id, state, started_at, ended_at, note, source FROM sessions ORDER BY started_at, id",
    ),
    intervals: await rows(
      c,
      "SELECT id, session_id, start_at, end_at FROM intervals ORDER BY start_at, id",
    ),
    reviews: await rows(
      c,
      "SELECT id, subject_id, topic_id, session_id, reviewed_at, duration, source, note FROM reviews ORDER BY reviewed_at, id",
    ),
    reminders: await rows(
      c,
      "SELECT id, task_id, due_at, delivered_at, error, status, accepted_at, attempts, source FROM reminders ORDER BY due_at, id",
    ),
    task_events: await rows(
      c,
      "SELECT id, task_id, kind, occurred_at, session_id, before_plan, after_plan FROM task_events ORDER BY occurred_at, id",
    ),
    schedule_templates: await rows(
      c,
      "SELECT id, title, weekdays, start_minute, end_minute, kind, subject_id, notes, active, created_at, updated_at FROM schedule_templates ORDER BY created_at, id",
    ),
    schedule_blocks: await rows(
      c,
      "SELECT id, on_date, start_minute, end_minute, title, kind, task_id, subject_id, notes, template_id, created_at, updated_at FROM schedule_blocks ORDER BY on_date, start_minute, id",
    ),
    settings: {
      routine: settings.routine,
      locale: settings.locale === "en" ? "en" : "zh-Hant",
    },
  };
}

function unique(values: string[], label: string) {
  if (new Set(values).size !== values.length)
    throw new Problem(`備份檔有重複的${label}，原有資料保持不變。`);
}

function assertIntegrity(snapshot: BackupSnapshot) {
  const examTasks = snapshot.exam_tasks ?? snapshot.exam_topics ?? [];
  unique(
    snapshot.subjects.map((row) => row.id),
    "科目",
  );
  unique(
    snapshot.subjects.map((row) => row.name.toLowerCase()),
    "科目名稱",
  );
  const systemKeys = snapshot.subjects
    .map((row) => row.system_key)
    .filter((value): value is string => Boolean(value));
  unique(systemKeys, "科目識別");
  unique(
    snapshot.topics.map((row) => row.id),
    "課題",
  );
  unique(
    snapshot.tasks.map((row) => row.id),
    "任務",
  );
  unique(
    snapshot.sessions.map((row) => row.id),
    "學習時段",
  );
  unique(
    snapshot.schedule_templates.map((row) => row.id),
    "固定作息",
  );
  unique(
    snapshot.schedule_blocks.map((row) => row.id),
    "日程時段",
  );
  const subjects = new Set(snapshot.subjects.map((row) => row.id));
  const topics = new Map(snapshot.topics.map((row) => [row.id, row]));
  const tasks = new Map(snapshot.tasks.map((row) => [row.id, row]));
  const exams = new Set(snapshot.exams.map((row) => row.id));
  const sessions = new Set(snapshot.sessions.map((row) => row.id));
  for (const topic of snapshot.topics) {
    if (!subjects.has(topic.subject_id))
      throw new Problem("備份檔的課題找不到對應科目，原有資料保持不變。");
  }
  for (const task of snapshot.tasks) {
    if (task.subject_id && !subjects.has(task.subject_id))
      throw new Problem("備份檔的任務找不到對應科目，原有資料保持不變。");
    if (task.topic_id) {
      const topic = topics.get(task.topic_id);
      if (!topic || topic.subject_id !== task.subject_id)
        throw new Problem("備份檔的任務與課題不相符，原有資料保持不變。");
    }
  }
  for (const exam of snapshot.exams) {
    if (exam.subject_id && !subjects.has(exam.subject_id))
      throw new Problem("備份檔的考試找不到對應科目，原有資料保持不變。");
  }
  for (const link of examTasks) {
    if (!exams.has(link.exam_id) || !tasks.has(link.task_id))
      throw new Problem("備份檔的考試關聯不完整，原有資料保持不變。");
  }
  for (const plan of snapshot.plans) {
    if (!tasks.has(plan.task_id))
      throw new Problem("備份檔的安排找不到對應任務，原有資料保持不變。");
  }
  for (const subtask of snapshot.subtasks) {
    if (!tasks.has(subtask.task_id))
      throw new Problem("備份檔的子項找不到對應任務，原有資料保持不變。");
  }
  const active = snapshot.sessions.filter(
    (row) => row.state === "RUNNING" || row.state === "PAUSED",
  );
  if (active.length > 1)
    throw new Problem("備份檔含有多於一個進行中的學習時段，原有資料保持不變。");
  for (const session of snapshot.sessions) {
    if (!tasks.has(session.task_id))
      throw new Problem("備份檔的學習時段找不到對應任務，原有資料保持不變。");
  }
  const live = new Set<string>();
  for (const interval of snapshot.intervals) {
    if (!sessions.has(interval.session_id))
      throw new Problem("備份檔的計時區間找不到對應時段，原有資料保持不變。");
    if (!interval.end_at) {
      if (live.has(interval.session_id))
        throw new Problem("備份檔的進行中計時區間重複，原有資料保持不變。");
      live.add(interval.session_id);
    }
  }
  for (const review of snapshot.reviews) {
    if (!subjects.has(review.subject_id))
      throw new Problem("備份檔的複習紀錄找不到對應科目，原有資料保持不變。");
    if (review.topic_id) {
      const topic = topics.get(review.topic_id);
      if (!topic || topic.subject_id !== review.subject_id)
        throw new Problem("備份檔的複習紀錄與課題不相符，原有資料保持不變。");
    }
    if (review.session_id && !sessions.has(review.session_id))
      throw new Problem("備份檔的複習紀錄找不到對應時段，原有資料保持不變。");
  }
  for (const reminder of snapshot.reminders) {
    if (!tasks.has(reminder.task_id))
      throw new Problem("備份檔的提醒找不到對應任務，原有資料保持不變。");
  }
  for (const event of snapshot.task_events) {
    if (!tasks.has(event.task_id))
      throw new Problem("備份檔的歷史紀錄找不到對應任務，原有資料保持不變。");
  }
  const templates = new Set(snapshot.schedule_templates.map((row) => row.id));
  for (const template of snapshot.schedule_templates) {
    if (template.end_minute <= template.start_minute)
      throw new Problem("備份檔的固定作息時間不正確，原有資料保持不變。");
    if (template.subject_id && !subjects.has(template.subject_id))
      throw new Problem("備份檔的固定作息找不到對應科目，原有資料保持不變。");
  }
  const templateDays = new Set<string>();
  for (const block of snapshot.schedule_blocks) {
    if (block.end_minute <= block.start_minute)
      throw new Problem("備份檔的日程時段時間不正確，原有資料保持不變。");
    if (block.task_id && !tasks.has(block.task_id))
      throw new Problem("備份檔的日程時段找不到對應任務，原有資料保持不變。");
    if (block.subject_id && !subjects.has(block.subject_id))
      throw new Problem("備份檔的日程時段找不到對應科目，原有資料保持不變。");
    if (block.template_id && !templates.has(block.template_id))
      throw new Problem("備份檔的日程時段找不到對應固定作息，原有資料保持不變。");
    if (block.template_id) {
      const key = `${block.template_id}:${block.on_date}`;
      if (templateDays.has(key))
        throw new Problem("備份檔有重複的固定作息時段，原有資料保持不變。");
      templateDays.add(key);
    }
  }
  return examTasks;
}

async function setTriggers(c: PoolClient, enabled: boolean) {
  const action = enabled ? "ENABLE" : "DISABLE";
  for (const table of STUDY_TABLES)
    await c.query(`ALTER TABLE ${table} ${action} TRIGGER USER`);
}

async function insertRows(
  c: PoolClient,
  table: string,
  columns: string[],
  values: unknown[][],
  jsonColumns: string[] = [],
) {
  if (!values.length) return;
  const casts = columns.map((column, index) =>
    jsonColumns.includes(column) ? `$${index + 1}::jsonb` : `$${index + 1}`,
  );
  const sql = `INSERT INTO ${table} (${columns.join(",")}) VALUES (${casts.join(",")})`;
  for (const row of values) {
    const encoded = row.map((value, index) =>
      jsonColumns.includes(columns[index]) && value != null
        ? JSON.stringify(value)
        : value,
    );
    await c.query(sql, encoded);
  }
}

export function parseBackup(body: unknown): BackupSnapshot {
  if (!body || typeof body !== "object" || Array.isArray(body))
    throw new Problem("備份檔不是留白匯出的學習資料，原有資料保持不變。");
  const raw = body as { version?: unknown };
  if (raw.version !== BACKUP_VERSION)
    throw new Problem("此備份版本不受支援，原有資料保持不變。");
  const parsed = backupSchema.safeParse(body);
  if (!parsed.success)
    throw new Problem("備份檔內容不完整或格式不正確，原有資料保持不變。");
  return parsed.data;
}

export async function restoreBackup(c: PoolClient, snapshot: BackupSnapshot) {
  const examTasks = assertIntegrity(snapshot);
  await setTriggers(c, false);
  await c.query("DELETE FROM schedule_blocks");
  await c.query("DELETE FROM schedule_templates");
  await c.query("DELETE FROM exam_tasks");
    await c.query("DELETE FROM reviews");
    await c.query("DELETE FROM intervals");
    await c.query("DELETE FROM reminders");
    await c.query("DELETE FROM task_events");
    await c.query("DELETE FROM sessions");
    await c.query("DELETE FROM subtasks");
    await c.query("DELETE FROM plans");
    await c.query("DELETE FROM tasks");
    await c.query("DELETE FROM exams");
    await c.query("DELETE FROM topics");
    await c.query("DELETE FROM subjects");

    await insertRows(
      c,
      "subjects",
      ["id", "name", "color", "system_key"],
      snapshot.subjects.map((row) => [
        row.id,
        row.name,
        row.color,
        row.system_key,
      ]),
    );
    await insertRows(
      c,
      "topics",
      ["id", "subject_id", "name"],
      snapshot.topics.map((row) => [row.id, row.subject_id, row.name]),
    );
    await insertRows(
      c,
      "exams",
      [
        "id",
        "title",
        "exam_date",
        "subject_id",
        "note",
        "status",
        "created_at",
        "updated_at",
      ],
      snapshot.exams.map((row) => [
        row.id,
        row.title,
        row.exam_date,
        row.subject_id,
        row.note,
        row.status,
        row.created_at,
        row.updated_at,
      ]),
    );
    await insertRows(
      c,
      "tasks",
      [
        "id",
        "title",
        "subject_id",
        "topic_id",
        "estimated",
        "remaining",
        "status",
        "note",
        "is_review",
        "bucket",
        "routine_date",
        "created_at",
        "updated_at",
        "completed_at",
        "cancelled_at",
        "priority_date",
      ],
      snapshot.tasks.map((row) => [
        row.id,
        row.title,
        row.subject_id,
        row.topic_id,
        row.estimated,
        row.remaining,
        row.status,
        row.note,
        row.is_review,
        row.bucket,
        row.routine_date,
        row.created_at,
        row.updated_at,
        row.completed_at,
        row.cancelled_at,
        row.priority_date,
      ]),
    );
    await insertRows(
      c,
      "exam_tasks",
      ["exam_id", "task_id", "created_at"],
      examTasks.map((row) => [row.exam_id, row.task_id, row.created_at]),
    );
    await insertRows(
      c,
      "plans",
      ["task_id", "level", "on_date", "fixed_time", "remind_at_start"],
      snapshot.plans.map((row) => [
        row.task_id,
        row.level,
        row.on_date,
        row.fixed_time,
        row.remind_at_start,
      ]),
    );
    await c.query(
      `INSERT INTO plans(task_id, level)
       SELECT id, 'UNSCHEDULED' FROM tasks t
       WHERE NOT EXISTS (SELECT 1 FROM plans p WHERE p.task_id = t.id)`,
    );
    await insertRows(
      c,
      "subtasks",
      ["id", "task_id", "title", "completed", "position"],
      snapshot.subtasks.map((row, index) => [
        row.id,
        row.task_id,
        row.title,
        row.completed,
        row.position ?? index + 1,
      ]),
    );
    await insertRows(
      c,
      "sessions",
      ["id", "task_id", "state", "started_at", "ended_at", "note", "source"],
      snapshot.sessions.map((row) => [
        row.id,
        row.task_id,
        row.state,
        row.started_at,
        row.ended_at,
        row.note,
        row.source,
      ]),
    );
    await insertRows(
      c,
      "intervals",
      ["id", "session_id", "start_at", "end_at"],
      snapshot.intervals.map((row) => [
        row.id,
        row.session_id,
        row.start_at,
        row.end_at,
      ]),
    );
    await insertRows(
      c,
      "reviews",
      [
        "id",
        "subject_id",
        "topic_id",
        "session_id",
        "reviewed_at",
        "duration",
        "source",
        "note",
      ],
      snapshot.reviews.map((row) => [
        row.id,
        row.subject_id,
        row.topic_id,
        row.session_id,
        row.reviewed_at,
        row.duration,
        row.source,
        row.note,
      ]),
    );
    await insertRows(
      c,
      "reminders",
      [
        "id",
        "task_id",
        "due_at",
        "delivered_at",
        "error",
        "status",
        "accepted_at",
        "attempts",
        "source",
      ],
      snapshot.reminders.map((row) => [
        row.id,
        row.task_id,
        row.due_at,
        row.delivered_at,
        row.error,
        // A sending reminder has no claim token after restore, so it can be claimed again.
        row.status === "sending" ? "pending" : row.status,
        row.accepted_at,
        row.attempts,
        row.source,
      ]),
    );
    await insertRows(
      c,
      "task_events",
      [
        "id",
        "task_id",
        "kind",
        "occurred_at",
        "session_id",
        "before_plan",
        "after_plan",
      ],
      snapshot.task_events.map((row) => [
        row.id,
        row.task_id,
        row.kind,
        row.occurred_at,
        row.session_id,
        row.before_plan,
        row.after_plan,
      ]),
      ["before_plan", "after_plan"],
    );
    await insertRows(
      c,
      "schedule_templates",
      [
        "id",
        "title",
        "weekdays",
        "start_minute",
        "end_minute",
        "kind",
        "subject_id",
        "notes",
        "active",
        "created_at",
        "updated_at",
      ],
      snapshot.schedule_templates.map((row) => [
        row.id,
        row.title,
        row.weekdays,
        row.start_minute,
        row.end_minute,
        row.kind,
        row.subject_id,
        row.notes,
        row.active,
        row.created_at,
        row.updated_at,
      ]),
    );
    await insertRows(
      c,
      "schedule_blocks",
      [
        "id",
        "on_date",
        "start_minute",
        "end_minute",
        "title",
        "kind",
        "task_id",
        "subject_id",
        "notes",
        "template_id",
        "created_at",
        "updated_at",
      ],
      snapshot.schedule_blocks.map((row) => [
        row.id,
        row.on_date,
        row.start_minute,
        row.end_minute,
        row.title,
        row.kind,
        row.task_id,
        row.subject_id,
        row.notes,
        row.template_id,
        row.created_at,
        row.updated_at,
      ]),
    );
    await c.query(
      "UPDATE settings SET routine=$1::jsonb, locale=$2 WHERE id=1",
      [JSON.stringify(snapshot.settings.routine), snapshot.settings.locale],
    );
    await c.query(
      `SELECT setval(
         pg_get_serial_sequence('subtasks', 'position'),
         COALESCE((SELECT MAX(position) FROM subtasks), 1),
         EXISTS (SELECT 1 FROM subtasks)
       )`,
    );
    // Re-enable only after a successful write. A failed statement aborts the
    // transaction, and ROLLBACK restores the previous trigger state.
    await setTriggers(c, true);
}

export function restoreFailure(error: unknown) {
  const code = (error as { code?: string })?.code;
  if (code === "23514" || code === "23503" || code === "23505" || code === "23502")
    return new Problem("備份檔與目前的學習資料規則不符，原有資料保持不變。");
  return error;
}
