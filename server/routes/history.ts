import { Router } from "express";
import { z } from "zod";
import { addDays, isoDay, weekStart } from "../../shared/domain.ts";
import {
  historyCsv,
  summarizeWeeks,
  WEEK_COUNT,
  type HistoryCsvRow,
} from "../../shared/ownership.ts";
import { pool } from "../db.ts";
const app = Router();
const query = z.object({
  period: z.enum(["all", "week", "month"]).default("all"),
  subject: z.string().uuid().optional(),
  task: z.string().uuid().optional(),
  offset: z.coerce.number().int().min(0).max(1000000).default(0),
  limit: z.coerce.number().int().min(1).max(50).default(30),
  search: z.string().trim().max(200).default(""),
});
function bounds(period: string) {
  const day = isoDay();
  return period === "week"
    ? [weekStart(day), addDays(weekStart(day), 7)]
    : period === "month"
      ? [
          day.slice(0, 7) + "-01",
          addDays(day.slice(0, 7) + "-01", 32).slice(0, 7) + "-01",
        ]
      : [null, null];
}
app.get("/api/history/tasks", async (req, res) => {
  const q = query.parse(req.query),
    [from, to] = bounds(q.period);
  const rows = (
    await pool.query(
      `SELECT e.*,t.title,t.subject_id,t.status,t.completed_at,t.cancelled_at,s.note AS session_note,s.source AS session_source,
        COALESCE((SELECT SUM(EXTRACT(EPOCH FROM(i.end_at-i.start_at)))/60 FROM intervals i WHERE i.session_id=e.session_id AND i.end_at IS NOT NULL),0)::float8 AS session_minutes
       FROM task_events e JOIN tasks t ON t.id=e.task_id LEFT JOIN sessions s ON s.id=e.session_id
       WHERE ($1::uuid IS NULL OR t.subject_id=$1) AND ($2::uuid IS NULL OR t.id=$2) AND ($3::timestamptz IS NULL OR e.occurred_at>=$3) AND ($4::timestamptz IS NULL OR e.occurred_at<$4) AND ($7::text='' OR strpos(lower(t.title),lower($7))>0) ORDER BY e.occurred_at DESC,e.id DESC LIMIT $5 OFFSET $6`,
      [
        q.subject || null,
        q.task || null,
        from ? from + "T00:00:00+08:00" : null,
        to ? to + "T00:00:00+08:00" : null,
        q.limit + 1,
        q.offset,
        q.search,
      ],
    )
  ).rows;
  const month = bounds("month");
  const completed = Number(
    (
      await pool.query(
        "SELECT COUNT(*) FROM tasks WHERE completed_at>=$1 AND completed_at<$2 AND ($3::uuid IS NULL OR subject_id=$3)",
        [
          month[0] + "T00:00:00+08:00",
          month[1] + "T00:00:00+08:00",
          q.subject || null,
        ],
      )
    ).rows[0].count,
  );
  res.json({
    items: rows.slice(0, q.limit),
    hasMore: rows.length > q.limit,
    completedThisMonth: completed,
  });
});
app.get("/api/history/reviews", async (req, res) => {
  const q = query.parse(req.query),
    [from, to] = bounds(q.period);
  const rows = (
    await pool.query(
      `SELECT r.* FROM reviews r LEFT JOIN topics tp ON tp.id=r.topic_id WHERE ($1::uuid IS NULL OR r.subject_id=$1) AND ($2::timestamptz IS NULL OR r.reviewed_at>=$2) AND ($3::timestamptz IS NULL OR r.reviewed_at<$3) AND ($6::text='' OR strpos(lower(r.note),lower($6))>0 OR strpos(lower(COALESCE(tp.name,'')),lower($6))>0) ORDER BY r.reviewed_at DESC,r.id DESC LIMIT $4 OFFSET $5`,
      [
        q.subject || null,
        from ? from + "T00:00:00+08:00" : null,
        to ? to + "T00:00:00+08:00" : null,
        q.limit + 1,
        q.offset,
        q.search,
      ],
    )
  ).rows;
  res.json({ items: rows.slice(0, q.limit), hasMore: rows.length > q.limit });
});
app.get("/api/subjects/:id/reviews", async (req, res) => {
  const subject = z.string().uuid().parse(req.params.id);
  const latest = (
    await pool.query(
      "SELECT DISTINCT ON(topic_id) * FROM reviews WHERE subject_id=$1 ORDER BY topic_id,reviewed_at DESC,id DESC",
      [subject],
    )
  ).rows;
  const recent = (
    await pool.query(
      "SELECT * FROM reviews WHERE subject_id=$1 ORDER BY reviewed_at DESC,id DESC LIMIT 10",
      [subject],
    )
  ).rows;
  res.json({ latest, recent });
});
app.get("/api/history/archive", async (req, res) => {
  const q = query
    .extend({
      status: z.enum(["COMPLETED", "CANCELLED"]).optional(),
      legacy: z.enum(["true"]).optional(),
    })
    .parse(req.query);
  const rows = (
    await pool.query(
      `SELECT * FROM tasks WHERE status IN ('COMPLETED','CANCELLED') AND ($1::text IS NULL OR status=$1) AND ($2::uuid IS NULL OR subject_id=$2) AND ($3::boolean=false OR (completed_at IS NULL AND cancelled_at IS NULL)) AND ($6::text='' OR strpos(lower(title),lower($6))>0) ORDER BY COALESCE(completed_at,cancelled_at,created_at) DESC,id DESC LIMIT $4 OFFSET $5`,
      [
        q.status || null,
        q.subject || null,
        !!q.legacy,
        q.limit + 1,
        q.offset,
        q.search,
      ],
    )
  ).rows;
  res.json({ items: rows.slice(0, q.limit), hasMore: rows.length > q.limit });
});
app.get("/api/history/weeks", async (_req, res) => {
  const [subjects, tasks, sessions, intervals] = await Promise.all([
    pool.query("SELECT id, name FROM subjects"),
    pool.query("SELECT id, subject_id, completed_at FROM tasks"),
    pool.query("SELECT id, task_id FROM sessions"),
    pool.query("SELECT session_id, start_at, end_at FROM intervals"),
  ]);
  const now = new Date();
  res.json({
    weeks: summarizeWeeks({
      day: isoDay(now),
      now: now.getTime(),
      weeks: WEEK_COUNT,
      subjects: subjects.rows,
      tasks: tasks.rows,
      sessions: sessions.rows,
      intervals: intervals.rows,
    }),
  });
});

app.get("/api/history/export.csv", async (_req, res) => {
  const rows = (
    await pool.query(
      `SELECT s.started_at,
              COALESCE(sub.name, '未分類') AS subject,
              COALESCE(tp.name, '') AS topic,
              t.title,
              COALESCE((
                SELECT SUM(EXTRACT(EPOCH FROM (COALESCE(i.end_at, now()) - i.start_at))) / 60
                FROM intervals i WHERE i.session_id = s.id
              ), 0)::float8 AS minutes,
              s.note
         FROM sessions s
         JOIN tasks t ON t.id = s.task_id
         LEFT JOIN subjects sub ON sub.id = t.subject_id
         LEFT JOIN topics tp ON tp.id = t.topic_id
        ORDER BY s.started_at, s.id`,
    )
  ).rows as {
    started_at: Date | string;
    subject: string;
    topic: string;
    title: string;
    minutes: number;
    note: string;
  }[];
  const csvRows: HistoryCsvRow[] = rows.map((row) => ({
    date: isoDay(row.started_at),
    subject: row.subject,
    topic: row.topic,
    title: row.title,
    minutes: Math.round(Number(row.minutes) * 10) / 10,
    note: row.note ?? "",
  }));
  const day = isoDay();
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader(
    "Content-Disposition",
    `attachment; filename="liubai-history-${day}.csv"`,
  );
  res.send(historyCsv(csvRows));
});

export default app;
