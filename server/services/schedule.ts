import type { PoolClient } from "pg";
import { z } from "zod";
import { addDays, weekStart } from "../../shared/domain.ts";
import {
  hkWeekday,
  SCHEDULE_KINDS,
  uniqueWeekdays,
  type ScheduleBlock,
  type ScheduleTemplate,
} from "../../shared/schedule.ts";
import { date, id, Problem, title } from "./common.ts";

export const scheduleKind = z.enum(SCHEDULE_KINDS);
export const startMinute = z.number().int().min(0).max(1439);
export const endMinute = z.number().int().min(1).max(1440);
const notes = z
  .string()
  .trim()
  .max(2000)
  .nullable()
  .optional();
const weekdays = z
  .array(z.number().int().min(1).max(7))
  .min(1)
  .max(7)
  .transform(uniqueWeekdays)
  .refine((days) => days.length > 0, "請選擇至少一天");

export const blockInput = z
  .object({
    on_date: date,
    start_minute: startMinute,
    end_minute: endMinute,
    title,
    kind: scheduleKind.default("STUDY"),
    task_id: id.nullable().optional().default(null),
    subject_id: id.nullable().optional().default(null),
    notes: notes.default(null),
    template_id: id.nullable().optional().default(null),
  })
  .refine((row) => row.end_minute > row.start_minute, {
    message: "結束時間須晚於開始時間",
    path: ["end_minute"],
  });

export const blockPatch = z
  .object({
    on_date: date.optional(),
    start_minute: startMinute.optional(),
    end_minute: endMinute.optional(),
    title: title.optional(),
    kind: scheduleKind.optional(),
    task_id: id.nullable().optional(),
    subject_id: id.nullable().optional(),
    notes: notes,
    template_id: id.nullable().optional(),
  })
  .refine(
    (row) =>
      row.start_minute === undefined ||
      row.end_minute === undefined ||
      row.end_minute > row.start_minute,
    { message: "結束時間須晚於開始時間", path: ["end_minute"] },
  );

export const templateInput = z
  .object({
    title,
    weekdays,
    start_minute: startMinute,
    end_minute: endMinute,
    kind: scheduleKind.default("FIXED"),
    subject_id: id.nullable().optional().default(null),
    notes: notes.default(null),
    active: z.boolean().optional().default(true),
  })
  .refine((row) => row.end_minute > row.start_minute, {
    message: "結束時間須晚於開始時間",
    path: ["end_minute"],
  });

export const templatePatch = z
  .object({
    title: title.optional(),
    weekdays: weekdays.optional(),
    start_minute: startMinute.optional(),
    end_minute: endMinute.optional(),
    kind: scheduleKind.optional(),
    subject_id: id.nullable().optional(),
    notes: notes,
    active: z.boolean().optional(),
  })
  .refine(
    (row) =>
      row.start_minute === undefined ||
      row.end_minute === undefined ||
      row.end_minute > row.start_minute,
    { message: "結束時間須晚於開始時間", path: ["end_minute"] },
  );

export const blockMove = z
  .object({
    on_date: date.optional(),
    start_minute: startMinute.optional(),
    end_minute: endMinute.optional(),
  })
  .refine(
    (row) =>
      row.start_minute === undefined ||
      row.end_minute === undefined ||
      row.end_minute > row.start_minute,
    { message: "結束時間須晚於開始時間", path: ["end_minute"] },
  );

export const applyInput = z
  .object({
    on_date: date.optional(),
    week_start: date.optional(),
    template_ids: z.array(id).max(200).optional(),
  })
  .refine((row) => !(row.on_date && row.week_start), {
    message: "請選擇套用到一天或一週",
  });

const BLOCK_COLUMNS = `id, on_date, start_minute, end_minute, title, kind, task_id, subject_id, notes, template_id, created_at, updated_at`;
const TEMPLATE_COLUMNS = `id, title, weekdays, start_minute, end_minute, kind, subject_id, notes, active, created_at, updated_at`;

function asBlock(row: Record<string, unknown>): ScheduleBlock {
  return {
    ...(row as unknown as ScheduleBlock),
    start_minute: Number(row.start_minute),
    end_minute: Number(row.end_minute),
    created_at:
      row.created_at instanceof Date
        ? row.created_at.toISOString()
        : String(row.created_at),
    updated_at:
      row.updated_at instanceof Date
        ? row.updated_at.toISOString()
        : String(row.updated_at),
  };
}

function asTemplate(row: Record<string, unknown>): ScheduleTemplate {
  const days = Array.isArray(row.weekdays)
    ? (row.weekdays as unknown[]).map(Number)
    : [];
  return {
    ...(row as unknown as ScheduleTemplate),
    weekdays: uniqueWeekdays(days),
    start_minute: Number(row.start_minute),
    end_minute: Number(row.end_minute),
    created_at:
      row.created_at instanceof Date
        ? row.created_at.toISOString()
        : String(row.created_at),
    updated_at:
      row.updated_at instanceof Date
        ? row.updated_at.toISOString()
        : String(row.updated_at),
  };
}

export async function listBlocks(
  c: PoolClient,
  from: string,
  to: string,
) {
  const rows = (
    await c.query(
      `SELECT ${BLOCK_COLUMNS} FROM schedule_blocks WHERE on_date>=$1 AND on_date<=$2 ORDER BY on_date, start_minute, id`,
      [from, to],
    )
  ).rows;
  return rows.map((row) => asBlock(row));
}

export async function listTemplates(c: PoolClient) {
  const rows = (
    await c.query(
      `SELECT ${TEMPLATE_COLUMNS} FROM schedule_templates ORDER BY start_minute, title, id`,
    )
  ).rows;
  return rows.map((row) => asTemplate(row));
}

export async function getBlock(c: PoolClient, blockId: string) {
  const row = (
    await c.query(`SELECT ${BLOCK_COLUMNS} FROM schedule_blocks WHERE id=$1`, [
      blockId,
    ])
  ).rows[0];
  if (!row) throw new Problem("找不到此時段", 404);
  return asBlock(row);
}

export async function getTemplate(c: PoolClient, templateId: string) {
  const row = (
    await c.query(
      `SELECT ${TEMPLATE_COLUMNS} FROM schedule_templates WHERE id=$1`,
      [templateId],
    )
  ).rows[0];
  if (!row) throw new Problem("找不到此固定作息", 404);
  return asTemplate(row);
}

async function assertSubject(c: PoolClient, subjectId: string | null | undefined) {
  if (
    subjectId &&
    !(await c.query("SELECT 1 FROM subjects WHERE id=$1", [subjectId])).rowCount
  )
    throw new Problem("找不到此科目");
}

async function assertTask(c: PoolClient, taskId: string | null | undefined) {
  if (
    taskId &&
    !(await c.query("SELECT 1 FROM tasks WHERE id=$1", [taskId])).rowCount
  )
    throw new Problem("找不到此任務");
}

async function inheritSubject(
  c: PoolClient,
  taskId: string | null | undefined,
  subjectId: string | null | undefined,
) {
  if (subjectId || !taskId) return subjectId ?? null;
  const row = (
    await c.query("SELECT subject_id FROM tasks WHERE id=$1", [taskId])
  ).rows[0];
  return (row?.subject_id as string | null) ?? null;
}

export async function createBlock(
  c: PoolClient,
  input: z.infer<typeof blockInput>,
) {
  await assertTask(c, input.task_id);
  const subjectId = await inheritSubject(c, input.task_id, input.subject_id);
  await assertSubject(c, subjectId);
  if (input.template_id) await getTemplate(c, input.template_id);
  const row = (
    await c.query(
      `INSERT INTO schedule_blocks(on_date,start_minute,end_minute,title,kind,task_id,subject_id,notes,template_id)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING ${BLOCK_COLUMNS}`,
      [
        input.on_date,
        input.start_minute,
        input.end_minute,
        input.title,
        input.kind,
        input.task_id,
        subjectId,
        input.notes ? input.notes : null,
        input.template_id,
      ],
    )
  ).rows[0];
  return asBlock(row);
}

export async function updateBlock(
  c: PoolClient,
  blockId: string,
  patch: z.infer<typeof blockPatch>,
) {
  const current = await getBlock(c, blockId);
  const next = {
    on_date: patch.on_date ?? current.on_date,
    start_minute: patch.start_minute ?? current.start_minute,
    end_minute: patch.end_minute ?? current.end_minute,
    title: patch.title ?? current.title,
    kind: patch.kind ?? current.kind,
    task_id: patch.task_id === undefined ? current.task_id : patch.task_id,
    subject_id:
      patch.subject_id === undefined ? current.subject_id : patch.subject_id,
    notes:
      patch.notes === undefined
        ? current.notes
        : patch.notes
          ? patch.notes
          : null,
    template_id:
      patch.template_id === undefined ? current.template_id : patch.template_id,
  };
  if (next.end_minute <= next.start_minute)
    throw new Problem("結束時間須晚於開始時間");
  await assertTask(c, next.task_id);
  if (patch.task_id && patch.subject_id === undefined)
    next.subject_id = await inheritSubject(c, next.task_id, next.subject_id);
  await assertSubject(c, next.subject_id);
  if (next.template_id) await getTemplate(c, next.template_id);
  const row = (
    await c.query(
      `UPDATE schedule_blocks SET on_date=$2,start_minute=$3,end_minute=$4,title=$5,kind=$6,task_id=$7,subject_id=$8,notes=$9,template_id=$10
       WHERE id=$1 RETURNING ${BLOCK_COLUMNS}`,
      [
        blockId,
        next.on_date,
        next.start_minute,
        next.end_minute,
        next.title,
        next.kind,
        next.task_id,
        next.subject_id,
        next.notes,
        next.template_id,
      ],
    )
  ).rows[0];
  return asBlock(row);
}

export async function deleteBlock(c: PoolClient, blockId: string) {
  const result = await c.query("DELETE FROM schedule_blocks WHERE id=$1", [
    blockId,
  ]);
  if (!result.rowCount) throw new Problem("找不到此時段", 404);
}

export async function createTemplate(
  c: PoolClient,
  input: z.infer<typeof templateInput>,
) {
  await assertSubject(c, input.subject_id);
  const row = (
    await c.query(
      `INSERT INTO schedule_templates(title,weekdays,start_minute,end_minute,kind,subject_id,notes,active)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING ${TEMPLATE_COLUMNS}`,
      [
        input.title,
        input.weekdays,
        input.start_minute,
        input.end_minute,
        input.kind,
        input.subject_id,
        input.notes ? input.notes : null,
        input.active,
      ],
    )
  ).rows[0];
  return asTemplate(row);
}

export async function updateTemplate(
  c: PoolClient,
  templateId: string,
  patch: z.infer<typeof templatePatch>,
) {
  const current = await getTemplate(c, templateId);
  const next = {
    title: patch.title ?? current.title,
    weekdays: patch.weekdays ?? current.weekdays,
    start_minute: patch.start_minute ?? current.start_minute,
    end_minute: patch.end_minute ?? current.end_minute,
    kind: patch.kind ?? current.kind,
    subject_id:
      patch.subject_id === undefined ? current.subject_id : patch.subject_id,
    notes:
      patch.notes === undefined
        ? current.notes
        : patch.notes
          ? patch.notes
          : null,
    active: patch.active ?? current.active,
  };
  if (next.end_minute <= next.start_minute)
    throw new Problem("結束時間須晚於開始時間");
  await assertSubject(c, next.subject_id);
  const row = (
    await c.query(
      `UPDATE schedule_templates SET title=$2,weekdays=$3,start_minute=$4,end_minute=$5,kind=$6,subject_id=$7,notes=$8,active=$9
       WHERE id=$1 RETURNING ${TEMPLATE_COLUMNS}`,
      [
        templateId,
        next.title,
        next.weekdays,
        next.start_minute,
        next.end_minute,
        next.kind,
        next.subject_id,
        next.notes,
        next.active,
      ],
    )
  ).rows[0];
  return asTemplate(row);
}

export async function deleteTemplate(c: PoolClient, templateId: string) {
  const result = await c.query("DELETE FROM schedule_templates WHERE id=$1", [
    templateId,
  ]);
  if (!result.rowCount) throw new Problem("找不到此固定作息", 404);
}

export async function applyTemplates(
  c: PoolClient,
  input: z.infer<typeof applyInput>,
  today: string,
) {
  const dates = input.on_date
    ? [input.on_date]
    : Array.from({ length: 7 }, (_, i) =>
        addDays(weekStart(input.week_start ?? today), i),
      );
  const templates = (await listTemplates(c)).filter(
    (row) =>
      row.active &&
      (!input.template_ids || input.template_ids.includes(row.id)),
  );
  const created: ScheduleBlock[] = [];
  let skipped = 0;
  for (const day of dates) {
    const weekday = hkWeekday(day);
    for (const template of templates) {
      if (!template.weekdays.includes(weekday)) continue;
      const existing = await c.query(
        "SELECT 1 FROM schedule_blocks WHERE template_id=$1 AND on_date=$2",
        [template.id, day],
      );
      if (existing.rowCount) {
        skipped += 1;
        continue;
      }
      const row = (
        await c.query(
          `INSERT INTO schedule_blocks(on_date,start_minute,end_minute,title,kind,subject_id,notes,template_id)
           VALUES($1,$2,$3,$4,$5,$6,$7,$8)
           ON CONFLICT (template_id, on_date) WHERE template_id IS NOT NULL DO NOTHING
           RETURNING ${BLOCK_COLUMNS}`,
          [
            day,
            template.start_minute,
            template.end_minute,
            template.title,
            template.kind,
            template.subject_id,
            template.notes,
            template.id,
          ],
        )
      ).rows[0];
      if (row) created.push(asBlock(row));
      else skipped += 1;
    }
  }
  return { created, skipped, dates };
}
