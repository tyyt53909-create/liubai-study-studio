import { Router } from "express";
import type { PoolClient } from "pg";
import { z } from "zod";
import { SUBJECT_COLORS } from "../../shared/domain.ts";
import { pool, tx } from "../db.ts";
import { id, Problem, title } from "../services/common.ts";
const app = Router();
const name = title.max(60);
async function usage(
  c: PoolClient,
  column: "subject_id" | "topic_id",
  value: string,
) {
  const r = (
    await c.query(
      `SELECT (SELECT COUNT(*) FROM tasks WHERE ${column}=$1)::int AS tasks,
       (SELECT COUNT(*) FROM reviews WHERE ${column}=$1)::int AS reviews`,
      [value],
    )
  ).rows[0] as { tasks: number; reviews: number };
  return r;
}
function inUse(kind: string, u: { tasks: number; reviews: number }) {
  const parts = [
    u.tasks ? `${u.tasks} 個任務` : "",
    u.reviews ? `${u.reviews} 筆複習紀錄` : "",
  ].filter(Boolean);
  return new Problem(
    `此${kind}仍有 ${parts.join("及")}，為保留學習紀錄不能刪除；可改名繼續使用。`,
    409,
  );
}
app.post("/api/subjects", async (req, res) => {
  const b = z
    .object({ name, color: z.enum(SUBJECT_COLORS).optional() })
    .parse(req.body);
  res
    .status(201)
    .json(
      (
        await pool.query(
          "INSERT INTO subjects(name,color) VALUES($1,COALESCE($2,'green')) RETURNING *",
          [b.name, b.color ?? null],
        )
      ).rows[0],
    );
});
app.patch("/api/subjects/:id", async (req, res) => {
  const subjectId = id.parse(req.params.id);
  const b = z
    .object({ name: name.optional(), color: z.enum(SUBJECT_COLORS).optional() })
    .refine((x) => x.name !== undefined || x.color !== undefined, "請提供名稱或顏色")
    .parse(req.body);
  const row = await tx(async (c) => {
    const dup =
      b.name &&
      (
        await c.query(
          "SELECT 1 FROM subjects WHERE lower(name)=lower($1) AND id<>$2",
          [b.name, subjectId],
        )
      ).rowCount;
    if (dup) throw new Problem("已有同名科目", 409);
    const updated = (
      await c.query(
        "UPDATE subjects SET name=COALESCE($2,name),color=COALESCE($3,color) WHERE id=$1 RETURNING *",
        [subjectId, b.name ?? null, b.color ?? null],
      )
    ).rows[0];
    if (!updated) throw new Problem("找不到科目", 404);
    return updated;
  });
  res.json(row);
});
app.delete("/api/subjects/:id", async (req, res) => {
  const subjectId = id.parse(req.params.id);
  await tx(async (c) => {
    const subject = (
      await c.query("SELECT * FROM subjects WHERE id=$1 FOR UPDATE", [
        subjectId,
      ])
    ).rows[0];
    if (!subject) throw new Problem("找不到科目", 404);
    if (subject.system_key)
      throw new Problem("固定英文時間依賴此科目，只可改名或改色，不能刪除。", 409);
    const u = await usage(c, "subject_id", subjectId);
    if (u.tasks || u.reviews) throw inUse("科目", u);
    await c.query("DELETE FROM topics WHERE subject_id=$1", [subjectId]);
    await c.query("DELETE FROM subjects WHERE id=$1", [subjectId]);
  });
  res.json({ ok: true });
});
app.post("/api/topics", async (req, res) => {
  const b = z.object({ name, subject_id: id }).parse(req.body);
  res
    .status(201)
    .json(
      (
        await pool.query(
          "INSERT INTO topics(subject_id,name) VALUES($1,$2) RETURNING *",
          [b.subject_id, b.name],
        )
      ).rows[0],
    );
});
app.patch("/api/topics/:id", async (req, res) => {
  const topicId = id.parse(req.params.id);
  const b = z.object({ name }).parse(req.body);
  const row = await tx(async (c) => {
    const topic = (
      await c.query("SELECT * FROM topics WHERE id=$1 FOR UPDATE", [topicId])
    ).rows[0];
    if (!topic) throw new Problem("找不到 Topic", 404);
    if (
      (
        await c.query(
          "SELECT 1 FROM topics WHERE subject_id=$1 AND lower(name)=lower($2) AND id<>$3",
          [topic.subject_id, b.name, topicId],
        )
      ).rowCount
    )
      throw new Problem("此科目已有同名 Topic", 409);
    return (
      await c.query("UPDATE topics SET name=$2 WHERE id=$1 RETURNING *", [
        topicId,
        b.name,
      ])
    ).rows[0];
  });
  res.json(row);
});
app.delete("/api/topics/:id", async (req, res) => {
  const topicId = id.parse(req.params.id);
  await tx(async (c) => {
    const topic = (
      await c.query("SELECT * FROM topics WHERE id=$1 FOR UPDATE", [topicId])
    ).rows[0];
    if (!topic) throw new Problem("找不到 Topic", 404);
    const u = await usage(c, "topic_id", topicId);
    if (u.tasks || u.reviews) throw inUse(" Topic ", u);
    await c.query("DELETE FROM topics WHERE id=$1", [topicId]);
  });
  res.json({ ok: true });
});

export default app;
