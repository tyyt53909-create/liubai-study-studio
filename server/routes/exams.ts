import { Router } from "express";
import type { PoolClient } from "pg";
import { z } from "zod";
import { ENGLISH_ROUTINE_KEY } from "../../shared/domain.ts";
import { pool, tx } from "../db.ts";
import { date, id, Problem, taskInput, title } from "../services/common.ts";
import { examDetail, examSummaries } from "../services/exams.ts";
const app = Router();
const note = z
  .string()
  .trim()
  .max(2000)
  .nullable()
  .transform((v) => v || null);
const examInput = z.object({
  title,
  exam_date: date.nullable().default(null),
  subject_id: id.nullable().default(null),
  note: note.default(null),
});
const examPatch = examInput
  .partial()
  .extend({ status: z.enum(["active", "archived"]).optional() });
const linkInput = z.union([
  z.object({ task_id: id }).strict(),
  taskInput.omit({ subtasks: true }),
]);

async function lockExam(c: PoolClient, examId: string) {
  if (!(await c.query("SELECT 1 FROM exams WHERE id=$1 FOR UPDATE", [examId])).rowCount)
    throw new Problem("找不到此考試", 404);
}
async function checkSubject(c: PoolClient, subjectId: string | null | undefined) {
  if (subjectId && !(await c.query("SELECT 1 FROM subjects WHERE id=$1", [subjectId])).rowCount)
    throw new Problem("找不到此科目");
}

app.get("/api/exams", async (_req, res) => {
  res.json({ items: await examSummaries(pool) });
});
app.get("/api/exams/:id", async (req, res) => {
  const examId = id.parse(req.params.id);
  const c = await pool.connect();
  try {
    await c.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const data = await examDetail(c, examId);
    await c.query("COMMIT");
    res.json(data);
  } catch (e) {
    await c.query("ROLLBACK");
    throw e;
  } finally {
    c.release();
  }
});
app.post("/api/exams", async (req, res) => {
  const b = examInput.parse(req.body);
  const exam = await tx(async (c) => {
    await checkSubject(c, b.subject_id);
    const row = (
      await c.query(
        "INSERT INTO exams(title,exam_date,subject_id,note) VALUES($1,$2,$3,$4) RETURNING id",
        [b.title, b.exam_date, b.subject_id, b.note],
      )
    ).rows[0];
    return (await examSummaries(c, row.id))[0];
  });
  res.status(201).json(exam);
});
app.patch("/api/exams/:id", async (req, res) => {
  const examId = id.parse(req.params.id);
  const parsed = examPatch.parse(req.body);
  const b = Object.fromEntries(
    Object.entries(parsed).filter(([key]) => Object.hasOwn(req.body, key)),
  );
  const exam = await tx(async (c) => {
    await lockExam(c, examId);
    await checkSubject(c, b.subject_id as string | null | undefined);
    const entries = Object.entries(b);
    if (entries.length)
      await c.query(
        `UPDATE exams SET ${entries.map(([key], i) => `${key}=$${i + 2}`).join(",")} WHERE id=$1`,
        [examId, ...entries.map(([, value]) => value)],
      );
    return (await examSummaries(c, examId))[0];
  });
  res.json(exam);
});
app.delete("/api/exams/:id", async (req, res) => {
  const examId = id.parse(req.params.id);
  const result = await pool.query("DELETE FROM exams WHERE id=$1", [examId]);
  if (!result.rowCount) throw new Problem("找不到此考試", 404);
  res.json({ ok: true });
});
// Links an existing task, or captures a normal unscheduled task and links it in one transaction.
app.post("/api/exams/:id/tasks", async (req, res) => {
  const examId = id.parse(req.params.id);
  const b = linkInput.parse(req.body);
  const result = await tx(async (c) => {
    await lockExam(c, examId);
    let taskId: string;
    if ("task_id" in b) {
      if (!(await c.query("SELECT 1 FROM tasks WHERE id=$1", [b.task_id])).rowCount)
        throw new Problem("找不到任務", 404);
      taskId = b.task_id;
    } else {
      if (b.topic_id && !b.subject_id) throw new Problem("請先選擇 Topic 所屬科目");
      const english = b.subject_id
        ? (
            await c.query("SELECT system_key FROM subjects WHERE id=$1", [b.subject_id])
          ).rows[0]?.system_key === ENGLISH_ROUTINE_KEY
        : false;
      taskId = (
        await c.query(
          "INSERT INTO tasks(title,subject_id,topic_id,estimated,remaining,note,is_review,bucket) VALUES($1,$2,$3,$4,COALESCE($4::double precision,0),$5,$6,$7) RETURNING id",
          [b.title, b.subject_id, b.topic_id, b.estimated, b.note, b.is_review, english ? "ENGLISH" : "FLEXIBLE"],
        )
      ).rows[0].id;
      await c.query("INSERT INTO plans(task_id,level) VALUES($1,'UNSCHEDULED')", [taskId]);
    }
    const linked = await c.query(
      "INSERT INTO exam_tasks(exam_id,task_id) VALUES($1,$2) ON CONFLICT DO NOTHING",
      [examId, taskId],
    );
    if (linked.rowCount) await c.query("UPDATE exams SET updated_at=clock_timestamp() WHERE id=$1", [examId]);
    return { exam_id: examId, task_id: taskId, created: !("task_id" in b), linked: !!linked.rowCount };
  });
  res.status(result.linked ? 201 : 200).json(result);
});
app.delete("/api/exams/:id/tasks/:taskId", async (req, res) => {
  const examId = id.parse(req.params.id);
  const taskId = id.parse(req.params.taskId);
  await tx(async (c) => {
    await lockExam(c, examId);
    const removed = await c.query(
      "DELETE FROM exam_tasks WHERE exam_id=$1 AND task_id=$2",
      [examId, taskId],
    );
    if (!removed.rowCount) throw new Problem("此任務不在這個考試內", 404);
    await c.query("UPDATE exams SET updated_at=clock_timestamp() WHERE id=$1", [examId]);
  });
  res.json({ ok: true });
});
export default app;
