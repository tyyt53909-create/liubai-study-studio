import { Router } from "express";
import { addDays, isoDay } from "../../shared/domain.ts";
import { pool, tx } from "../db.ts";
import { date, id, Problem } from "../services/common.ts";
import {
  applyInput,
  applyTemplates,
  blockInput,
  blockMove,
  blockPatch,
  createBlock,
  createTemplate,
  deleteBlock,
  deleteTemplate,
  getBlock,
  getTemplate,
  listBlocks,
  listTemplates,
  templateInput,
  templatePatch,
  updateBlock,
  updateTemplate,
} from "../services/schedule.ts";

const app = Router();

function range(query: { from?: unknown; to?: unknown }) {
  const today = isoDay();
  const from = query.from ? date.parse(query.from) : today;
  const to = query.to ? date.parse(query.to) : from;
  if (to < from) throw new Problem("結束日期須不早於開始日期");
  if (addDays(from, 62) < to) throw new Problem("一次最多查看兩個月的日程");
  return { from, to };
}

app.get("/api/schedule/blocks", async (req, res) => {
  const { from, to } = range(req.query);
  const c = await pool.connect();
  try {
    res.json({ items: await listBlocks(c, from, to) });
  } finally {
    c.release();
  }
});

app.get("/api/schedule/blocks/:id", async (req, res) => {
  const blockId = id.parse(req.params.id);
  const c = await pool.connect();
  try {
    res.json(await getBlock(c, blockId));
  } finally {
    c.release();
  }
});

app.post("/api/schedule/blocks", async (req, res) => {
  const body = blockInput.parse(req.body);
  const block = await tx((c) => createBlock(c, body));
  res.status(201).json(block);
});

app.patch("/api/schedule/blocks/:id", async (req, res) => {
  const blockId = id.parse(req.params.id);
  const parsed = blockPatch.parse(req.body);
  const patch = Object.fromEntries(
    Object.entries(parsed).filter(([key]) => Object.hasOwn(req.body, key)),
  );
  const block = await tx((c) =>
    updateBlock(c, blockId, patch as Parameters<typeof updateBlock>[2]),
  );
  res.json(block);
});

app.post("/api/schedule/blocks/:id/move", async (req, res) => {
  const blockId = id.parse(req.params.id);
  const parsed = blockMove.parse(req.body);
  const patch = Object.fromEntries(
    Object.entries(parsed).filter(([key]) => Object.hasOwn(req.body, key)),
  );
  if (!Object.keys(patch).length) throw new Problem("請提供要移動的時間");
  const block = await tx((c) =>
    updateBlock(c, blockId, patch as Parameters<typeof updateBlock>[2]),
  );
  res.json(block);
});

app.delete("/api/schedule/blocks/:id", async (req, res) => {
  const blockId = id.parse(req.params.id);
  await tx((c) => deleteBlock(c, blockId));
  res.json({ ok: true });
});

app.get("/api/schedule/templates", async (_req, res) => {
  const c = await pool.connect();
  try {
    res.json({ items: await listTemplates(c) });
  } finally {
    c.release();
  }
});

app.get("/api/schedule/templates/:id", async (req, res) => {
  const templateId = id.parse(req.params.id);
  const c = await pool.connect();
  try {
    res.json(await getTemplate(c, templateId));
  } finally {
    c.release();
  }
});

app.post("/api/schedule/templates", async (req, res) => {
  const body = templateInput.parse(req.body);
  const template = await tx((c) => createTemplate(c, body));
  res.status(201).json(template);
});

app.patch("/api/schedule/templates/:id", async (req, res) => {
  const templateId = id.parse(req.params.id);
  const parsed = templatePatch.parse(req.body);
  const patch = Object.fromEntries(
    Object.entries(parsed).filter(([key]) => Object.hasOwn(req.body, key)),
  );
  const template = await tx((c) =>
    updateTemplate(c, templateId, patch as Parameters<typeof updateTemplate>[2]),
  );
  res.json(template);
});

app.delete("/api/schedule/templates/:id", async (req, res) => {
  const templateId = id.parse(req.params.id);
  await tx((c) => deleteTemplate(c, templateId));
  res.json({ ok: true });
});

app.post("/api/schedule/templates/apply", async (req, res) => {
  const body = applyInput.parse(req.body ?? {});
  const result = await tx((c) => applyTemplates(c, body, isoDay()));
  res.json(result);
});

export default app;
