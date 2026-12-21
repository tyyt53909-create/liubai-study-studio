import { Router } from "express";
import type { PoolClient } from "pg";
import { z } from "zod";
import { tx } from "../db.ts";
import { id, Problem, task, title } from "../services/common.ts";
const app = Router();
app.post("/api/tasks/:id/subtasks", async (req, res) => {
  const taskId = id.parse(req.params.id);
  const b = z.object({ title }).parse(req.body);
  await tx(async (c) => {
    const t = await task(c, taskId);
    if (["COMPLETED", "CANCELLED"].includes(t.status))
      throw new Problem("此任務已結束");
    await c.query("INSERT INTO subtasks(task_id,title) VALUES($1,$2)", [
      taskId,
      b.title,
    ]);
  });
  res.status(201).json({ ok: true });
});
async function openSubtask(c: PoolClient, subId: string) {
  const sub = (await c.query("SELECT * FROM subtasks WHERE id=$1", [subId]))
    .rows[0];
  if (!sub) throw new Problem("找不到子項", 404);
  const t = await task(c, sub.task_id);
  if (["COMPLETED", "CANCELLED"].includes(t.status))
    throw new Problem("此任務已結束");
  return t;
}
app.patch("/api/subtasks/:id", async (req, res) => {
  const subId = id.parse(req.params.id);
  const b = z
    .object({ completed: z.boolean().optional(), title: title.optional() })
    .refine(
      (x) => x.completed !== undefined || x.title !== undefined,
      "請提供要更新的內容",
    )
    .parse(req.body);
  await tx(async (c) => {
    const t = await openSubtask(c, subId);
    await c.query(
      "UPDATE subtasks SET completed=COALESCE($2,completed),title=COALESCE($3,title) WHERE id=$1",
      [subId, b.completed ?? null, b.title ?? null],
    );
    if (b.completed && t.status === "TODO")
      await c.query("UPDATE tasks SET status='IN_PROGRESS' WHERE id=$1", [
        t.id,
      ]);
  });
  res.json({ ok: true });
});
app.delete("/api/subtasks/:id", async (req, res) => {
  const subId = id.parse(req.params.id);
  await tx(async (c) => {
    const t = await openSubtask(c, subId);
    await c.query("DELETE FROM subtasks WHERE id=$1", [subId]);
    await c.query(
      "UPDATE tasks SET updated_at=clock_timestamp() WHERE id=$1",
      [t.id],
    );
  });
  res.json({ ok: true });
});

export default app;
