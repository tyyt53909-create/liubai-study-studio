import { Router } from "express";
import { z } from "zod";
import { pool, tx } from "../db.ts";
import { date, id, instant, minutes, Problem, title } from "../services/common.ts";
import { loadWorkspace, scheduleReview } from "../services/reviews.ts";

const app = Router();
const workspaceQuery = z.object({
  subject: id.optional(),
});
const scheduleInput = z
  .object({
    task_id: id.optional(),
    subject_id: id.nullable().optional(),
    topic_id: id.nullable().optional(),
    on_date: date.nullable(),
    title: title.optional(),
    remind: z.boolean().optional().default(false),
  })
  .refine((b) => b.task_id || b.subject_id, {
    message: "請選擇任務或科目",
  });

app.get("/api/reviews/workspace", async (req, res) => {
  const q = workspaceQuery.parse({
    subject: req.query.subject || undefined,
  });
  if (
    q.subject &&
    !(await pool.query("SELECT 1 FROM subjects WHERE id=$1", [q.subject])).rowCount
  )
    throw new Problem("找不到此科目", 404);
  res.json(await loadWorkspace(q.subject));
});

app.post("/api/reviews/schedule", async (req, res) => {
  const b = scheduleInput.parse(req.body);
  const created = await tx((c) =>
    scheduleReview(c, {
      task_id: b.task_id,
      subject_id: b.subject_id,
      topic_id: b.topic_id,
      on_date: b.on_date,
      title: b.title,
      remind: b.remind,
    }),
  );
  res.status(201).json(created);
});

app.post("/api/reviews", async (req, res) => {
  const b = z
    .object({
      subject_id: id,
      topic_id: id.nullable().default(null),
      reviewed_at: instant,
      duration: minutes.nullable().default(null),
      note: z.string().max(2000).default(""),
    })
    .parse(req.body);
  if (new Date(b.reviewed_at).getTime() > Date.now() + 60000)
    throw new Problem("複習紀錄不能設在未來");
  res
    .status(201)
    .json(
      (
        await pool.query(
          "INSERT INTO reviews(subject_id,topic_id,reviewed_at,duration,source,note) VALUES($1,$2,$3,$4,'MANUAL',$5) RETURNING *",
          [b.subject_id, b.topic_id, b.reviewed_at, b.duration, b.note],
        )
      ).rows[0],
    );
});

export default app;
