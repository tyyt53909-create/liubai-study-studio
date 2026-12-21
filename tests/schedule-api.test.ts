import assert from "node:assert/strict";
import { after, test } from "node:test";
import pg from "pg";
import { isoDay, weekStart } from "../shared/domain.ts";

pg.types.setTypeParser(1082, (v) => v);
const base = process.env.TEST_URL || "http://localhost:4318";
const db = new pg.Pool({
  connectionString:
    process.env.TEST_DATABASE_URL ||
    "postgres://study:study_local@localhost:55439/study_test",
});
after(() => db.end());
let cookie = "";

async function login() {
  const r = await fetch(base + "/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ password: process.env.TEST_PASSWORD }),
  });
  assert.equal(r.status, 200);
  cookie = r.headers.get("set-cookie")!.split(";")[0];
}

async function call(
  path: string,
  method = "GET",
  body?: unknown,
  status = 200,
) {
  const r = await fetch(base + "/api" + path, {
    method,
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const result = await r.json();
  assert.equal(r.status, status, JSON.stringify(result));
  return result;
}

test("schedule blocks validate, move, and survive task deletion", async () => {
  await login();
  const day = isoDay();
  await db.query("DELETE FROM schedule_blocks");
  await db.query("DELETE FROM schedule_templates");
  const subject = (await call("/state")).subjects[0];
  const task = await call(
    "/tasks",
    "POST",
    { title: "日程任務 " + Date.now(), subject_id: subject.id, estimated: 40 },
    201,
  );

  const invalid = await call(
    "/schedule/blocks",
    "POST",
    {
      on_date: day,
      start_minute: 600,
      end_minute: 600,
      title: "無效",
    },
    400,
  );
  assert.match(JSON.stringify(invalid), /結束時間|請檢查輸入欄位/);

  const created = await call(
    "/schedule/blocks",
    "POST",
    {
      on_date: day,
      start_minute: 20 * 60,
      end_minute: 20 * 60 + 45,
      title: "晚上溫習",
      kind: "STUDY",
      task_id: task.id,
    },
    201,
  );
  assert.equal(created.subject_id, subject.id);
  assert.equal(created.task_id, task.id);

  const listed = await call(`/schedule/blocks?from=${day}&to=${day}`);
  assert.equal(listed.items.some((row: { id: string }) => row.id === created.id), true);

  const moved = await call("/schedule/blocks/" + created.id + "/move", "POST", {
    start_minute: 19 * 60 + 30,
    end_minute: 20 * 60 + 15,
  });
  assert.equal(moved.start_minute, 19 * 60 + 30);

  const patched = await call("/schedule/blocks/" + created.id, "PATCH", {
    title: "晚上溫習英文",
    notes: "先做閱讀",
  });
  assert.equal(patched.title, "晚上溫習英文");
  assert.equal(patched.start_minute, 19 * 60 + 30);

  const overlap = await call(
    "/schedule/blocks",
    "POST",
    {
      on_date: day,
      start_minute: 20 * 60,
      end_minute: 21 * 60,
      title: "重疊休息",
      kind: "BREAK",
    },
    201,
  );
  assert.equal(overlap.kind, "BREAK");

  await db.query("DELETE FROM schedule_blocks WHERE id=$1", [created.id]);
  const stillThere = await db.query("SELECT 1 FROM tasks WHERE id=$1", [task.id]);
  assert.equal(stillThere.rowCount, 1);
  const recreated = await call(
    "/schedule/blocks",
    "POST",
    {
      on_date: day,
      start_minute: 19 * 60 + 30,
      end_minute: 20 * 60 + 15,
      title: "晚上溫習英文",
      kind: "STUDY",
      task_id: task.id,
    },
    201,
  );
  await db.query("UPDATE tasks SET status='CANCELLED' WHERE id=$1", [task.id]);
  const kept = await call("/schedule/blocks/" + recreated.id);
  assert.equal(kept.task_id, task.id);

  await call("/schedule/blocks/" + recreated.id, "DELETE");
  await call("/schedule/blocks/" + overlap.id, "DELETE");
  await call("/schedule/blocks/" + recreated.id, "GET", undefined, 404);
});

test("weekly templates apply idempotently and keep edited day instances", async () => {
  await login();
  const day = "2026-12-21";
  const week = weekStart(day);
  await db.query("DELETE FROM schedule_blocks");
  await db.query("DELETE FROM schedule_templates");

  const bad = await call(
    "/schedule/templates",
    "POST",
    {
      title: "沒有日子",
      weekdays: [],
      start_minute: 960,
      end_minute: 1020,
    },
    400,
  );
  assert.ok(bad.error);

  const tutoring = await call(
    "/schedule/templates",
    "POST",
    {
      title: "數學補習",
      weekdays: [1, 3],
      start_minute: 16 * 60 + 30,
      end_minute: 18 * 60,
      kind: "FIXED",
    },
    201,
  );
  const dinner = await call(
    "/schedule/templates",
    "POST",
    {
      title: "晚飯休息",
      weekdays: [1, 2, 3, 4, 5, 6, 7],
      start_minute: 19 * 60,
      end_minute: 20 * 60,
      kind: "BREAK",
    },
    201,
  );

  const first = await call("/schedule/templates/apply", "POST", {
    week_start: week,
  });
  assert.equal(first.created.length, 2 + 7);
  const second = await call("/schedule/templates/apply", "POST", {
    week_start: week,
  });
  assert.equal(second.created.length, 0);
  assert.ok(second.skipped >= 9);

  const monday = await call(`/schedule/blocks?from=${week}&to=${week}`);
  const instance = monday.items.find(
    (row: { template_id: string; on_date: string }) =>
      row.template_id === tutoring.id && row.on_date === week,
  );
  assert.ok(instance);
  await call("/schedule/blocks/" + instance.id, "PATCH", {
    title: "數學補習（改到晚上）",
    start_minute: 19 * 60,
    end_minute: 20 * 60 + 30,
  });
  const again = await call("/schedule/templates/apply", "POST", {
    on_date: week,
  });
  assert.equal(
    again.created.some(
      (row: { template_id: string }) => row.template_id === tutoring.id,
    ),
    false,
  );
  const edited = await call("/schedule/blocks/" + instance.id);
  assert.equal(edited.title, "數學補習（改到晚上）");

  await call("/schedule/blocks/" + instance.id, "DELETE");
  const templates = await call("/schedule/templates");
  assert.equal(
    templates.items.some((row: { id: string }) => row.id === tutoring.id),
    true,
  );
  await call("/schedule/templates/" + dinner.id, "PATCH", { active: false });
  const afterInactive = await call("/schedule/templates/apply", "POST", {
    on_date: week,
  });
  assert.equal(
    afterInactive.created.some(
      (row: { template_id: string }) => row.template_id === dinner.id,
    ),
    false,
  );
});

test("schedule backup export restore stays compatible with legacy files", async () => {
  await login();
  await db.query("DELETE FROM schedule_blocks");
  await db.query("DELETE FROM schedule_templates");
  const template = await call(
    "/schedule/templates",
    "POST",
    {
      title: "備份作息",
      weekdays: [2],
      start_minute: 480,
      end_minute: 540,
      kind: "FIXED",
    },
    201,
  );
  const block = await call(
    "/schedule/blocks",
    "POST",
    {
      on_date: "2026-12-22",
      start_minute: 480,
      end_minute: 540,
      title: "備份時段",
      kind: "FIXED",
      template_id: template.id,
    },
    201,
  );

  const exported = await (
    await fetch(base + "/api/backup/export", { headers: { Cookie: cookie } })
  ).json();
  assert.ok(exported.schedule_templates.some((row: { id: string }) => row.id === template.id));
  assert.ok(exported.schedule_blocks.some((row: { id: string }) => row.id === block.id));

  await call("/schedule/blocks/" + block.id, "DELETE");
  await call("/schedule/templates/" + template.id, "DELETE");
  const restored = await call("/backup/restore", "POST", exported);
  assert.equal(restored.ok, true);
  const after = await call("/schedule/blocks?from=2026-12-22&to=2026-12-22");
  assert.equal(after.items.some((row: { id: string }) => row.id === block.id), true);

  const legacy = structuredClone(exported);
  delete legacy.schedule_blocks;
  delete legacy.schedule_templates;
  const marker = await call(
    "/schedule/blocks",
    "POST",
    {
      on_date: isoDay(),
      start_minute: 600,
      end_minute: 630,
      title: "應被舊備份清掉",
    },
    201,
  );
  const legacyRestore = await call("/backup/restore", "POST", legacy);
  assert.equal(legacyRestore.ok, true);
  const gone = await db.query("SELECT 1 FROM schedule_blocks WHERE id=$1", [
    marker.id,
  ]);
  assert.equal(gone.rowCount, 0);
  const templates = await db.query("SELECT COUNT(*) FROM schedule_templates");
  assert.equal(Number(templates.rows[0].count), 0);
});
