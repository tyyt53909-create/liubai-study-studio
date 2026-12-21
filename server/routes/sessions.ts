import { Router } from "express";
import { z } from "zod";
import type { Session, Task } from "../../shared/domain.ts";
import { isoDay } from "../../shared/domain.ts";
import { pool, tx } from "../db.ts";
import {
  adjustRemaining,
  clock,
  closeInterval,
  date,
  id,
  instant,
  minutes,
  Problem,
  recordReview,
  sessionMinutes,
  sessionNote,
  syncSessionReview,
  task,
} from "../services/common.ts";

const app = Router();
const actionInput = z.object({
  action: z.enum(["start", "pause", "resume", "stop", "complete", "cancel"]),
  note: sessionNote.optional(),
});
const logInput = z
  .object({
    duration: minutes.positive().optional(),
    started_at: instant.optional(),
    ended_at: instant.optional(),
    date: date.optional(),
    start_time: clock.optional(),
    note: sessionNote.default(""),
  })
  .superRefine((b, ctx) => {
    if (b.date && !b.start_time)
      ctx.addIssue({
        code: "custom",
        message: "請同時填寫開始時間",
        path: ["start_time"],
      });
    if (b.start_time && !b.date)
      ctx.addIssue({
        code: "custom",
        message: "請同時填寫日期",
        path: ["date"],
      });
    if (!b.duration && !(b.started_at && b.ended_at) && !(b.date && b.start_time && b.duration))
      ctx.addIssue({
        code: "custom",
        message: "請填寫學習分鐘，或開始與結束時間",
        path: ["duration"],
      });
  });
const patchInput = z
  .object({
    note: sessionNote.optional(),
    duration: minutes.positive().optional(),
    started_at: instant.optional(),
  })
  .refine(
    (b) =>
      b.note !== undefined || b.duration !== undefined || b.started_at !== undefined,
    { message: "請提供要更新的欄位" },
  );

function future(at: Date) {
  return at.getTime() > Date.now() + 60000;
}
function resolveWindow(b: z.infer<typeof logInput>) {
  let start: Date;
  let end: Date;
  if (b.started_at) start = new Date(b.started_at);
  else if (b.date && b.start_time)
    start = new Date(`${b.date}T${b.start_time}:00+08:00`);
  else if (b.ended_at && b.duration)
    start = new Date(new Date(b.ended_at).getTime() - b.duration * 60000);
  else start = new Date(Date.now() - (b.duration ?? 0) * 60000);
  if (b.ended_at) end = new Date(b.ended_at);
  else if (b.duration) end = new Date(start.getTime() + b.duration * 60000);
  else end = new Date();
  const duration = (end.getTime() - start.getTime()) / 60000;
  if (!(duration > 0) || duration > 1440)
    throw new Problem("學習時段須介乎 0 至 1440 分鐘");
  if (future(start) || future(end) || end < start)
    throw new Problem("學習時段不能設在未來");
  if (b.duration && Math.abs(b.duration - duration) > 0.2 && b.ended_at)
    throw new Problem("分鐘與開始／結束時間不一致");
  return { start, end, duration };
}

async function loadSession(c: Parameters<typeof task>[0], sessionId: string) {
  const s = (
    await c.query("SELECT * FROM sessions WHERE id=$1 FOR UPDATE", [sessionId])
  ).rows[0] as Session | undefined;
  if (!s) throw new Problem("找不到學習時段", 404);
  return s;
}

app.post("/api/tasks/:id/action", async (req, res) => {
  const taskId = id.parse(req.params.id);
  const { action, note } = actionInput.parse(req.body);
  const result = await tx(async (c) => {
    const t = await task(c, taskId);
    const at = new Date();
    const active = (
      await c.query(
        "SELECT * FROM sessions WHERE state IN ('RUNNING','PAUSED')",
      )
    ).rows[0] as Session | undefined;
    if (t.status === "COMPLETED" || t.status === "CANCELLED") {
      if (
        (action === "complete" && t.status === "COMPLETED") ||
        (action === "cancel" && t.status === "CANCELLED")
      )
        return { ok: true };
      throw new Problem("此任務已結束");
    }
    if (action === "start" || action === "resume") {
      const today = isoDay(at);
      const moved = await c.query(
        "UPDATE plans SET level=CASE WHEN level='FIXED' THEN 'FIXED' ELSE 'DAY' END,on_date=$2,fixed_time=CASE WHEN level='FIXED' THEN fixed_time END,remind_at_start=(level='FIXED' AND remind_at_start) WHERE task_id=$1 AND NOT(level IN ('DAY','FIXED') AND on_date=$2)",
        [taskId, today],
      );
      // The task is starting now, so a linked reminder whose time has already passed today is moot.
      if (moved.rowCount)
        await c.query(
          "UPDATE reminders SET status='delivered',delivered_at=$2 WHERE task_id=$1 AND source='fixed' AND due_at<=$2 AND status='pending'",
          [taskId, at],
        );
      if (active) {
        if (active.task_id !== taskId)
          throw new Problem("請先暫時停止目前的學習，再開始另一個任務");
        if (active.state === "RUNNING") return { ok: true };
        await c.query("UPDATE sessions SET state='RUNNING' WHERE id=$1", [
          active.id,
        ]);
        await c.query(
          "INSERT INTO intervals(session_id,start_at) VALUES($1,$2)",
          [active.id, at],
        );
      } else {
        const s = (
          await c.query(
            "INSERT INTO sessions(task_id,state,started_at) VALUES($1,'RUNNING',$2) RETURNING *",
            [taskId, at],
          )
        ).rows[0];
        await c.query(
          "INSERT INTO intervals(session_id,start_at) VALUES($1,$2)",
          [s.id, at],
        );
      }
      await c.query("UPDATE tasks SET status='IN_PROGRESS' WHERE id=$1", [
        taskId,
      ]);
      return { ok: true };
    }
    if (action === "complete") {
      const n = Number(
        (
          await c.query(
            "SELECT COUNT(*) FROM subtasks WHERE task_id=$1 AND NOT completed",
            [taskId],
          )
        ).rows[0].count,
      );
      if (n) throw new Problem("還有未完成的子項，請先勾選或選擇「暫時停止」");
    }
    if (action === "pause" || action === "stop") {
      if (!active || active.task_id !== taskId) return { ok: true };
    }
    if (active?.task_id === taskId) {
      await closeInterval(c, active, at);
      const state =
        action === "pause"
          ? "PAUSED"
          : action === "complete"
            ? "COMPLETED"
            : "STOPPED";
      await c.query(
        "UPDATE sessions SET state=$2,ended_at=$3,note=COALESCE($4,note) WHERE id=$1",
        [active.id, state, state === "PAUSED" ? null : at, note ?? null],
      );
      if (action !== "pause") await recordReview(c, active, t, at);
    }
    if (action === "complete" || action === "cancel") {
      await c.query(
        "UPDATE tasks SET status=$2,remaining=CASE WHEN $2='COMPLETED' THEN 0 ELSE remaining END WHERE id=$1",
        [taskId, action === "complete" ? "COMPLETED" : "CANCELLED"],
      );
      await c.query(
        "DELETE FROM reminders WHERE task_id=$1 AND delivered_at IS NULL",
        [taskId],
      );
    }
    return { ok: true };
  });
  res.json(result);
});

app.get("/api/tasks/:id/sessions", async (req, res) => {
  const taskId = id.parse(req.params.id);
  const found = await pool.query("SELECT id FROM tasks WHERE id=$1", [taskId]);
  if (!found.rowCount) throw new Problem("找不到任務", 404);
  const rows = (
    await pool.query(
      `SELECT s.*,
        COALESCE((SELECT SUM(EXTRACT(EPOCH FROM(i.end_at-i.start_at)))/60 FROM intervals i WHERE i.session_id=s.id AND i.end_at IS NOT NULL),0)::float8 AS duration
       FROM sessions s WHERE s.task_id=$1
       ORDER BY COALESCE(s.ended_at,s.started_at) DESC, s.id DESC
       LIMIT 50`,
      [taskId],
    )
  ).rows;
  res.json({ items: rows });
});

app.post("/api/tasks/:id/sessions", async (req, res) => {
  const taskId = id.parse(req.params.id);
  const body = logInput.parse(req.body);
  const window = resolveWindow(body);
  const created = await tx(async (c) => {
    const t = await task(c, taskId);
    if (t.status === "CANCELLED") throw new Problem("已取消的任務不能補錄學習");
    const s = (
      await c.query(
        "INSERT INTO sessions(task_id,state,started_at,ended_at,note,source) VALUES($1,'STOPPED',$2,$3,$4,'MANUAL') RETURNING *",
        [taskId, window.start, window.end, body.note],
      )
    ).rows[0] as Session;
    await c.query(
      "INSERT INTO intervals(session_id,start_at,end_at) VALUES($1,$2,$3)",
      [s.id, window.start, window.end],
    );
    await adjustRemaining(c, t, window.duration);
    if (t.status === "TODO")
      await c.query("UPDATE tasks SET status='IN_PROGRESS' WHERE id=$1", [
        taskId,
      ]);
    await syncSessionReview(c, s, t, window.end);
    return {
      ...s,
      duration: window.duration,
    };
  });
  res.status(201).json(created);
});

app.patch("/api/sessions/:id", async (req, res) => {
  const sessionId = id.parse(req.params.id);
  const body = patchInput.parse(req.body);
  const updated = await tx(async (c) => {
    const s = await loadSession(c, sessionId);
    const t = await task(c, s.task_id);
    const active = s.state === "RUNNING" || s.state === "PAUSED";
    if (active && (body.duration !== undefined || body.started_at !== undefined))
      throw new Problem("請先暫時停止，再調整這段學習時間");
    if (body.note !== undefined)
      await c.query("UPDATE sessions SET note=$2 WHERE id=$1", [
        sessionId,
        body.note,
      ]);
    if (!active && (body.duration !== undefined || body.started_at !== undefined)) {
      const oldDuration = await sessionMinutes(c, sessionId);
      const duration = body.duration ?? oldDuration;
      if (!(duration > 0) || duration > 1440)
        throw new Problem("學習時段須介乎 0 至 1440 分鐘");
      let start: Date;
      let end: Date;
      if (body.started_at) {
        start = new Date(body.started_at);
        end = new Date(start.getTime() + duration * 60000);
      } else if (body.duration !== undefined) {
        // Keep the recorded end, and move the start if the session is lengthened.
        end = s.ended_at ? new Date(s.ended_at) : new Date();
        if (end.getTime() > Date.now()) end = new Date();
        start = new Date(end.getTime() - duration * 60000);
      } else {
        start = new Date(s.started_at);
        end = new Date(start.getTime() + duration * 60000);
      }
      if (future(start) || future(end) || end < start)
        throw new Problem("學習時段不能設在未來");
      await c.query("DELETE FROM intervals WHERE session_id=$1", [sessionId]);
      await c.query(
        "INSERT INTO intervals(session_id,start_at,end_at) VALUES($1,$2,$3)",
        [sessionId, start, end],
      );
      await c.query(
        "UPDATE sessions SET started_at=$2,ended_at=$3 WHERE id=$1",
        [sessionId, start, end],
      );
      await adjustRemaining(c, t, duration - oldDuration);
      const next = { ...s, started_at: start.toISOString(), ended_at: end.toISOString() };
      await syncSessionReview(c, next, t, end);
    }
    await c.query("UPDATE tasks SET updated_at=clock_timestamp() WHERE id=$1", [
      t.id,
    ]);
    const row = (
      await c.query(
        `SELECT s.*,
          COALESCE((SELECT SUM(EXTRACT(EPOCH FROM(i.end_at-i.start_at)))/60 FROM intervals i WHERE i.session_id=s.id AND i.end_at IS NOT NULL),0)::float8 AS duration
         FROM sessions s WHERE s.id=$1`,
        [sessionId],
      )
    ).rows[0];
    return row;
  });
  res.json(updated);
});

app.delete("/api/sessions/:id", async (req, res) => {
  const sessionId = id.parse(req.params.id);
  await tx(async (c) => {
    const s = await loadSession(c, sessionId);
    if (s.state === "RUNNING" || s.state === "PAUSED")
      throw new Problem("請先暫時停止，再刪除這段學習");
    const t = await task(c, s.task_id);
    const duration = await sessionMinutes(c, sessionId);
    await c.query("DELETE FROM reviews WHERE session_id=$1", [sessionId]);
    await c.query("DELETE FROM intervals WHERE session_id=$1", [sessionId]);
    await c.query("DELETE FROM sessions WHERE id=$1", [sessionId]);
    await adjustRemaining(c, t as Task, -duration);
    await c.query("UPDATE tasks SET updated_at=clock_timestamp() WHERE id=$1", [
      t.id,
    ]);
  });
  res.json({ ok: true });
});

export default app;
