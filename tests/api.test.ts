import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { after, test } from "node:test";
import pg from "pg";
import {
  addDays,
  bucketForSubject,
  capacity,
  ENGLISH_ROUTINE_KEY,
  isoDay,
  overdueTasks,
  taskActual,
  weekStart,
} from "../shared/domain.ts";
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
    body: body ? JSON.stringify(body) : undefined,
  });
  const result = await r.json();
  assert.equal(r.status, status, JSON.stringify(result));
  if (path === "/state") {
    // v0.1 mutation regression assertions inspect persisted rows independently of the bounded wire snapshot.
    for (const table of [
      "tasks",
      "plans",
      "sessions",
      "intervals",
      "reviews",
      "subtasks",
      "reminders",
    ])
      result[table] = (
        await db.query(
          `SELECT * FROM ${table}${table === "subtasks" ? " ORDER BY position" : ""}`,
        )
      ).rows;
    delete result.totals;
  }
  return result;
}
test("A–J real PostgreSQL API integration and session invariants", async () => {
  assert.equal(
    (await db.query("SELECT current_database() AS name")).rows[0].name,
    "study_test",
  );
  await login();
  await db.query("TRUNCATE tasks,reviews CASCADE");
  const state = await call("/state");
  const subject = state.subjects.find((x: any) => x.name === "Chinese");
  const prefix = "API-" + Date.now();
  const make = (name: string, estimated = 60, extras = {}) =>
    call(
      "/tasks",
      "POST",
      {
        title: prefix + " " + name,
        subject_id: subject.id,
        estimated,
        ...extras,
      },
      201,
    );
  const t = await make("partial", 60, { subtasks: ["甲", "乙", "丙"] });
  let s = await call("/state");
  assert.equal(
    s.plans.find((p: any) => p.task_id === t.id).level,
    "UNSCHEDULED",
  );
  assert.equal(t.topic_id, null);
  for (const level of ["MONTH", "WEEK", "DAY", "FIXED", "UNSCHEDULED"]) {
    await call("/tasks/" + t.id + "/plan", "PUT", {
      level,
      on_date: "2026-09-07",
      fixed_time: "20:00",
    });
    s = await call("/state");
    assert.equal(s.plans.find((p: any) => p.task_id === t.id).level, level);
  }
  await call("/tasks/" + t.id + "/plan", "PUT", {
    level: "DAY",
    on_date: isoDay(),
  });
  await call("/tasks/" + t.id + "/priority", "PUT", {
    priority_date: isoDay(),
  });
  s = await call("/state");
  assert.equal(s.tasks.find((x: any) => x.id === t.id).priority_date, isoDay());
  await call("/tasks/" + t.id + "/priority", "PUT", { priority_date: null });
  await call("/tasks/" + t.id + "/action", "POST", { action: "start" });
  await call("/tasks/" + t.id + "/action", "POST", { action: "start" });
  s = await call("/state");
  let sessions = s.sessions.filter((x: any) => x.task_id === t.id);
  assert.equal(sessions.length, 1);
  const sid = sessions[0].id;
  await db.query(
    "UPDATE intervals SET start_at=$2 WHERE session_id=$1 AND end_at IS NULL",
    [sid, new Date(Date.now() - 35 * 60000)],
  );
  await call("/tasks/" + t.id + "/action", "POST", { action: "pause" });
  s = await call("/state");
  const actual = taskActual(s, t.id, Date.now());
  assert.ok(actual >= 35 && actual < 35.1);
  assert.equal(s.reviews.filter((r: any) => r.session_id === sid).length, 0);
  assert.ok(s.tasks.find((x: any) => x.id === t.id).remaining <= 25);
  await call("/tasks/" + t.id + "/action", "POST", { action: "pause" });
  s = await call("/state");
  assert.equal(taskActual(s, t.id, Date.now()), actual);
  const other = await make("other");
  await call(
    "/tasks/" + other.id + "/action",
    "POST",
    { action: "start" },
    400,
  );
  const sub = s.subtasks.filter((x: any) => x.task_id === t.id);
  assert.deepEqual(
    sub.map((x: any) => x.title),
    ["甲", "乙", "丙"],
  );
  for (const x of sub.slice(0, 2))
    await call("/subtasks/" + x.id, "PATCH", { completed: true });
  await call("/tasks/" + t.id + "/action", "POST", { action: "complete" }, 400);
  await call("/tasks/" + t.id + "/action", "POST", { action: "resume" });
  await call("/tasks/" + t.id + "/action", "POST", { action: "stop" });
  await call("/tasks/" + t.id + "/action", "POST", { action: "stop" });
  s = await call("/state");
  assert.equal(s.tasks.find((x: any) => x.id === t.id).status, "IN_PROGRESS");
  assert.equal(s.reviews.filter((r: any) => r.session_id === sid).length, 1);
  await call("/tasks/" + t.id, "PATCH", { remaining: 33 });
  await call("/tasks/" + t.id + "/action", "POST", { action: "start" });
  await call("/subtasks/" + sub[2].id, "PATCH", { completed: true });
  await call("/tasks/" + t.id + "/action", "POST", { action: "complete" });
  await call("/tasks/" + t.id + "/action", "POST", { action: "complete" });
  s = await call("/state");
  assert.equal(s.tasks.find((x: any) => x.id === t.id).status, "COMPLETED");
  assert.equal(s.tasks.find((x: any) => x.id === t.id).remaining, 0);
  assert.equal(s.sessions.filter((x: any) => x.task_id === t.id).length, 2);
  await call("/tasks/" + other.id + "/reminder", "PUT", {
    due_at: new Date(Date.now() + 60000).toISOString(),
  });
  await call("/tasks/" + other.id + "/action", "POST", { action: "cancel" });
  s = await call("/state");
  assert.equal(s.tasks.find((x: any) => x.id === other.id).status, "CANCELLED");
  assert.equal(
    s.reminders.filter((r: any) => r.task_id === other.id).length,
    0,
  );
  const noReview = await make("non-review", 40, { is_review: false });
  await call("/tasks/" + noReview.id + "/action", "POST", { action: "start" });
  s = await call("/state");
  const ns = s.sessions.find((x: any) => x.task_id === noReview.id);
  assert.equal(
    s.plans.find((x: any) => x.task_id === noReview.id).level,
    "DAY",
  );
  assert.equal(
    s.plans.find((x: any) => x.task_id === noReview.id).on_date,
    isoDay(),
  );
  await db.query("UPDATE intervals SET start_at=$2 WHERE session_id=$1", [
    ns.id,
    new Date(Date.now() - 27 * 60000),
  ]);
  await call("/tasks/" + noReview.id + "/action", "POST", {
    action: "complete",
  });
  s = await call("/state");
  assert.equal(s.reviews.filter((r: any) => r.session_id === ns.id).length, 0);
  assert.ok(Math.abs(40 - taskActual(s, noReview.id, Date.now()) - 13) < 0.1);
  const writing = state.topics.find(
      (x: any) => x.subject_id === subject.id && x.name === "Writing",
    ),
    classical = state.topics.find((x: any) => x.name === "Classical Chinese");
  for (const [topic, d] of [
    [writing, "2026-09-01"],
    [classical, "2026-09-05"],
  ])
    await call(
      "/reviews",
      "POST",
      {
        subject_id: subject.id,
        topic_id: topic.id,
        reviewed_at: d + "T10:00:00+08:00",
        duration: 30,
        note: prefix,
      },
      201,
    );
  await call(
    "/reviews",
    "POST",
    { subject_id: subject.id, reviewed_at: "2099-09-01T10:00:00+08:00" },
    400,
  );
  const mismatch = state.topics.find((x: any) => x.subject_id !== subject.id);
  await make("bad-topic", 30, { topic_id: mismatch.id })
    .then(() => assert.fail("must reject mismatched topic"))
    .catch((e) => assert.match(e.message, /400/));
  await call("/routine", "PUT", state.routine);
  if (
    state.routine.days[new Date(isoDay() + "T12:00:00+08:00").getUTCDay()]
      .english
  ) {
    const customEnglish = await make("custom English", 40, {
      subject_id: state.subjects.find((x: any) => x.name === "English").id,
      bucket: "ENGLISH",
    });
    await call("/tasks/" + customEnglish.id + "/plan", "PUT", {
      level: "DAY",
      on_date: isoDay(),
    });
    const r1 = await call("/routine/start", "POST", {}),
      r2 = await call("/routine/start", "POST", {});
    assert.equal(r1.id, r2.id);
    assert.equal(r1.estimated, 80);
    assert.equal(
      capacity(await call("/state"), isoDay(), "ENGLISH", Date.now()).used,
      120,
    );
  }
  const remind = await make("reminder");
  await call("/tasks/" + remind.id + "/reminder", "PUT", {
    due_at: new Date(Date.now() + 60000).toISOString(),
  });
  await db.query(
    "UPDATE reminders SET due_at=now()-interval '1 second' WHERE task_id=$1",
    [remind.id],
  );
  const due = await call("/reminders/claim", "POST", {
    deviceId: "12345678-1234-4234-8234-123456789abc",
  });
  const hit = due.find((x: any) => x.taskId === remind.id);
  assert.ok(hit);
  await call("/reminders/" + hit.id + "/ack", "POST", {
    claimToken: hit.claimToken,
  });
  assert.ok(
    !(
      await call("/reminders/claim", "POST", {
        deviceId: "12345678-1234-4234-8234-123456789abc",
      })
    ).find((x: any) => x.id === hit.id),
  );
  const cross = await fetch(base + "/api/tasks", {
    method: "POST",
    headers: {
      Origin: "https://attacker.invalid",
      "Content-Type": "application/json",
    },
    body: "{}",
  });
  assert.equal(cross.status, 403);
  await call(
    "/tasks/" + remind.id + "/plan",
    "PUT",
    { level: "DAY", on_date: "2026-02-31" },
    400,
  );
});

test("v0.2 task events, immutable history, access control and bounded loading", async () => {
  await login();
  const wire = () =>
    fetch(base + "/api/state", { headers: { Cookie: cookie } }).then((r) =>
      r.json(),
    );
  const initial = await wire();
  const subject = initial.subjects.find((s: any) => s.name === "Chinese");
  const t = await call(
    "/tasks",
    "POST",
    { title: "v02 history", subject_id: subject.id, estimated: 30 },
    201,
  );
  const events = async () => (await call("/history/tasks?task=" + t.id)).items;
  assert.equal(
    (await events()).filter((e: any) => e.kind === "CREATED").length,
    1,
  );
  for (const level of ["WEEK", "DAY", "FIXED"]) {
    const data = { level, on_date: isoDay(), fixed_time: "22:00" };
    await call("/tasks/" + t.id + "/plan", "PUT", data);
    await call("/tasks/" + t.id + "/plan", "PUT", data);
  }
  let e = await events();
  assert.equal(e.filter((x: any) => x.kind === "PLAN_CHANGED").length, 3);
  const earliest = e.filter((x: any) => x.kind === "PLAN_CHANGED").at(-1);
  assert.equal(earliest.before_plan.level, "UNSCHEDULED");
  assert.equal(earliest.after_plan.level, "WEEK");
  await call("/tasks/" + t.id + "/action", "POST", { action: "start" });
  await call("/tasks/" + t.id + "/action", "POST", { action: "start" });
  await call("/tasks/" + t.id + "/action", "POST", { action: "stop" });
  await db.query("UPDATE tasks SET created_at='2025-01-01' WHERE id=$1", [
    t.id,
  ]);
  const count = (await call("/history/tasks?period=month")).completedThisMonth;
  await Promise.all([
    call("/tasks/" + t.id + "/action", "POST", { action: "complete" }),
    call("/tasks/" + t.id + "/action", "POST", { action: "complete" }),
  ]);
  const completed = (await db.query("SELECT * FROM tasks WHERE id=$1", [t.id]))
    .rows[0];
  assert.ok(completed.completed_at);
  assert.ok(completed.updated_at);
  assert.equal(
    (await call("/history/tasks?period=month")).completedThisMonth,
    count + 1,
  );
  e = await events();
  for (const kind of [
    "CREATED",
    "SESSION_STARTED",
    "SESSION_STOPPED",
    "COMPLETED",
  ])
    assert.equal(e.filter((x: any) => x.kind === kind).length, 1, kind);
  await assert.rejects(
    db.query("UPDATE task_events SET kind='CANCELLED' WHERE task_id=$1", [
      t.id,
    ]),
    /immutable/,
  );
  const cancelled = await call(
    "/tasks",
    "POST",
    { title: "v02 cancel", subject_id: subject.id },
    201,
  );
  await call("/tasks/" + cancelled.id + "/action", "POST", {
    action: "cancel",
  });
  await call("/tasks/" + cancelled.id + "/action", "POST", {
    action: "cancel",
  });
  assert.ok(
    (
      await db.query("SELECT cancelled_at FROM tasks WHERE id=$1", [
        cancelled.id,
      ])
    ).rows[0].cancelled_at,
  );
  assert.equal(
    (await call("/history/tasks?task=" + cancelled.id)).items.filter(
      (x: any) => x.kind === "CANCELLED",
    ).length,
    1,
  );
  // Imported pre-v0.2 rows have unknown end timestamps; migrations must not invent one.
  await db.query("ALTER TABLE tasks DISABLE TRIGGER task_event");
  let legacy;
  try {
    legacy = (
      await db.query(
        "INSERT INTO tasks(title,subject_id,estimated,remaining,bucket,status,created_at) VALUES('legacy unknown',$1,30,0,'FLEXIBLE','COMPLETED','2025-01-01') RETURNING *",
        [subject.id],
      )
    ).rows[0];
  } finally {
    await db.query("ALTER TABLE tasks ENABLE TRIGGER task_event");
  }
  const { readFile } = await import("node:fs/promises");
  await db.query(
    await readFile("server/migrations/002-foundation.sql", "utf8"),
  );
  assert.equal(
    (await db.query("SELECT completed_at FROM tasks WHERE id=$1", [legacy.id]))
      .rows[0].completed_at,
    null,
  );
  assert.ok(
    (await call("/history/archive?legacy=true")).items.some(
      (x: any) => x.id === legacy.id,
    ),
  );
  // 18-month-shaped old review history does not enter a periodic snapshot.
  const before = await wire();
  await db.query(
    "INSERT INTO reviews(subject_id,reviewed_at,duration,source) SELECT $1,now()-interval '100 days'-n*interval '1 minute',30,'MANUAL' FROM generate_series(1,2000)n",
    [subject.id],
  );
  await db.query(
    "WITH created AS (INSERT INTO sessions(task_id,state,started_at,ended_at) SELECT $1,'STOPPED',now()-interval '100 days'-n*interval '1 hour',now()-interval '100 days'-n*interval '1 hour'+interval '30 minutes' FROM generate_series(1,2000)n RETURNING id,started_at,ended_at) INSERT INTO intervals(session_id,start_at,end_at) SELECT id,started_at,ended_at FROM created",
    [legacy.id],
  );
  const loadAt = performance.now();
  const after = await wire();
  console.log(
    "Bounded snapshot with 2000 old sessions/intervals/reviews:",
    JSON.stringify(after).length,
    "bytes,",
    Math.round(performance.now() - loadAt),
    "ms",
  );
  assert.equal(after.reviews.length, 0);
  assert.equal(after.sessions.length, 0);
  assert.equal(after.intervals.length, 0);
  assert.ok(JSON.stringify(after).length <= JSON.stringify(before).length + 50);
  const reviews = await call("/history/reviews?limit=30");
  assert.equal(reviews.items.length, 30);
  assert.equal(reviews.hasMore, true);
  assert.ok(
    (await call("/subjects/" + subject.id + "/reviews")).recent.length <= 10,
  );
  const page = await call("/history/tasks?limit=2");
  assert.equal(page.items.length, 2);
  assert.equal(page.hasMore, true);
  for (const path of [
    "/state",
    "/history/tasks",
    "/history/reviews",
    "/subjects/" + subject.id + "/reviews",
  ])
    assert.equal((await fetch(base + "/api" + path)).status, 401);
  assert.equal(
    (
      await fetch(base + "/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      })
    ).status,
    401,
  );
  const old = cookie;
  await call("/auth/logout", "POST", {});
  assert.equal(
    (await fetch(base + "/api/state", { headers: { Cookie: old } })).status,
    401,
  );
  await login();
});

test("v0.2 reminder claims race, retries and replacement", async () => {
  await login();
  const state = await call("/state");
  const subject = state.subjects[0];
  const t = await call(
    "/tasks",
    "POST",
    { title: "v02 claim race", subject_id: subject.id },
    201,
  );
  await call("/tasks/" + t.id + "/reminder", "PUT", {
    due_at: new Date(Date.now() + 60000).toISOString(),
  });
  await db.query(
    "UPDATE reminders SET due_at=now()-interval '1 second' WHERE task_id=$1",
    [t.id],
  );
  const devices = [
    "12345678-1234-4234-8234-123456789abc",
    "12345678-1234-4234-8234-123456789abd",
  ];
  const race = await Promise.all(
    devices.map((deviceId) => call("/reminders/claim", "POST", { deviceId })),
  );
  const claims = race.flat().filter((x: any) => x.taskId === t.id);
  assert.equal(claims.length, 1);
  const claim = claims[0];
  await call("/reminders/" + claim.id + "/validate", "POST", {
    claimToken: claim.claimToken,
  });
  await call(
    "/reminders/" + claim.id + "/ack",
    "POST",
    { claimToken: devices[0] },
    404,
  );
  await db.query(
    "UPDATE reminders SET claimed_at=now()-interval '1 minute' WHERE id=$1",
    [claim.id],
  );
  const winner =
    devices[race.findIndex((x) => x.some((r: any) => r.id === claim.id))];
  const retry = await call("/reminders/claim", "POST", { deviceId: winner });
  assert.equal(
    retry.find((x: any) => x.id === claim.id).claimToken,
    claim.claimToken,
  );
  await call("/reminders/" + claim.id + "/ack", "POST", {
    claimToken: claim.claimToken,
  });
  await call("/reminders/" + claim.id + "/ack", "POST", {
    claimToken: claim.claimToken,
  });
  assert.equal(
    (await db.query("SELECT status FROM reminders WHERE id=$1", [claim.id]))
      .rows[0].status,
    "delivered",
  );
  await call("/tasks/" + t.id + "/reminder", "PUT", {
    due_at: new Date(Date.now() + 120000).toISOString(),
  });
  await call(
    "/reminders/" + claim.id + "/validate",
    "POST",
    { claimToken: claim.claimToken },
    404,
  );
  await db.query(
    "UPDATE reminders SET due_at=now()-interval '1 second' WHERE task_id=$1",
    [t.id],
  );
  const replacement = (
    await call("/reminders/claim", "POST", { deviceId: winner })
  ).find((x: any) => x.taskId === t.id);
  assert.notEqual(replacement.id, claim.id);
  await call("/tasks/" + t.id + "/action", "POST", { action: "complete" });
  await call(
    "/reminders/" + replacement.id + "/validate",
    "POST",
    { claimToken: replacement.claimToken },
    404,
  );
});

test("v0.2 Push/browser competition and expired subscription cleanup", async () => {
  await login();
  const { claimReminders, pushTick } = await import(
    "../server/services/reminders.ts"
  );
  const { pool } = await import("../server/db.ts");
  try {
    assert.equal(
      (await pool.query("SELECT current_database() AS n")).rows[0].n,
      "study_test",
    );
    const subject = (await call("/state")).subjects[0];
    const t = await call(
      "/tasks",
      "POST",
      { title: "push competition", subject_id: subject.id },
      201,
    );
    await call("/tasks/" + t.id + "/reminder", "PUT", {
      due_at: new Date(Date.now() + 60000).toISOString(),
    });
    await db.query(
      "UPDATE reminders SET due_at=now()-interval '1 second' WHERE task_id=$1",
      [t.id],
    );
    const results = await Promise.all([
      claimReminders("browser:race"),
      claimReminders("push:race"),
    ]);
    assert.equal(results.flat().filter((r) => r.task_id === t.id).length, 1);
    const owned = results.flat().find((r) => r.task_id === t.id)!;
    await db.query(
      "UPDATE reminders SET claimed_at=now()-interval '1 minute' WHERE id=$1",
      [owned.id],
    );
    assert.ok(
      (await claimReminders(owned.recipient, false)).some(
        (r) => r.id === owned.id,
      ),
    );
    await call("/tasks/" + t.id + "/action", "POST", { action: "cancel" });
    const t2 = await call(
      "/tasks",
      "POST",
      { title: "expired push", subject_id: subject.id },
      201,
    );
    await call("/tasks/" + t2.id + "/reminder", "PUT", {
      due_at: new Date(Date.now() + 60000).toISOString(),
    });
    await db.query(
      "UPDATE reminders SET due_at=now()-interval '1 second' WHERE task_id=$1",
      [t2.id],
    );
    assert.ok(
      !(await claimReminders("browser:excluded", false)).some(
        (r) => r.task_id === t2.id,
      ),
    );
    await db.query(
      "INSERT INTO push_subscriptions(endpoint,subscription) VALUES('https://fcm.googleapis.com/test-expired','{}')",
    );
    let attempts = 0;
    await pushTick((async () => {
      attempts++;
      throw Object.assign(new Error("gone"), { statusCode: 410 });
    }) as any);
    assert.ok(attempts > 0);
    assert.equal(
      (
        await db.query(
          "SELECT 1 FROM push_subscriptions WHERE endpoint='https://fcm.googleapis.com/test-expired'",
        )
      ).rowCount,
      0,
    );
    const r = (
      await db.query("SELECT * FROM reminders WHERE task_id=$1", [t2.id])
    ).rows[0];
    assert.equal(r.status, "error");
    assert.equal(r.recipient, null);
    assert.equal(r.delivered_at, null);
  } finally {
    await pool.end();
  }
});

test("v0.2 compact timer aggregates match persisted effective minutes", async () => {
  await login();
  const subject = (await call("/state")).subjects[0];
  const t = await call(
    "/tasks",
    "POST",
    { title: "compact totals", subject_id: subject.id, estimated: 60 },
    201,
  );
  await call("/tasks/" + t.id + "/action", "POST", { action: "start" });
  await db.query(
    "UPDATE intervals SET start_at=$2 WHERE session_id IN (SELECT id FROM sessions WHERE task_id=$1) AND end_at IS NULL",
    [t.id, new Date(Date.now() - 35 * 60000)],
  );
  await call("/tasks/" + t.id + "/action", "POST", { action: "pause" });
  const wire = await fetch(base + "/api/state", {
    headers: { Cookie: cookie },
  }).then((r) => r.json());
  const actual = taskActual(wire, t.id, Date.parse(wire.now));
  assert.ok(actual >= 35 && actual < 35.1);
  assert.equal(wire.intervals.length, 0);
  assert.ok(
    wire.sessions.find((x: any) => x.task_id === t.id).elapsed_closed >= 2100,
  );
  await call("/tasks/" + t.id + "/action", "POST", { action: "stop" });
});

test("partial task edits preserve existing topic, estimate and English bucket", async () => {
  await login();
  const s = await call("/state");
  const subject = s.subjects.find((x: any) => x.name === "English");
  const topic = s.topics.find((x: any) => x.subject_id === subject.id);
  const t = await call(
    "/tasks",
    "POST",
    {
      title: "English partial patch",
      subject_id: subject.id,
      topic_id: topic.id,
      estimated: 90,
      bucket: "ENGLISH",
      note: "retain this",
      is_review: false,
    },
    201,
  );
  await call("/tasks/" + t.id + "/action", "POST", { action: "start" });
  await call("/tasks/" + t.id + "/action", "POST", { action: "pause" });
  await call("/tasks/" + t.id, "PATCH", { remaining: 40 });
  const after = (await db.query("SELECT * FROM tasks WHERE id=$1", [t.id]))
    .rows[0];
  assert.equal(after.remaining, 40);
  assert.equal(after.estimated, 90);
  assert.equal(after.topic_id, topic.id);
  assert.equal(after.bucket, "ENGLISH");
  assert.equal(after.note, "retain this");
  assert.equal(after.is_review, false);
  await call("/tasks/" + t.id + "/action", "POST", { action: "stop" });
});

test("v0.3 title-only capture can start unclassified and fill classification/estimate later", async () => {
  await login();
  const t = await call("/tasks", "POST", { title: "v03 quick capture" }, 201);
  assert.equal(t.subject_id, null);
  assert.equal(t.estimated, null);
  assert.equal(t.remaining, 0);
  const plan = (await db.query("SELECT * FROM plans WHERE task_id=$1", [t.id]))
    .rows[0];
  assert.equal(plan.level, "UNSCHEDULED");
  assert.equal(plan.remind_at_start, false);
  await call("/tasks", "POST", { title: "  " }, 400);
  await call(`/tasks/${t.id}/action`, "POST", { action: "start" });
  await db.query(
    "UPDATE intervals SET start_at=now()-interval '5 minutes' WHERE session_id IN (SELECT id FROM sessions WHERE task_id=$1) AND end_at IS NULL",
    [t.id],
  );
  await call(`/tasks/${t.id}/action`, "POST", { action: "stop" });
  assert.equal(
    (
      await db.query(
        "SELECT * FROM reviews WHERE session_id IN (SELECT id FROM sessions WHERE task_id=$1)",
        [t.id],
      )
    ).rowCount,
    0,
  );
  const s = await call("/state"),
    subject = s.subjects.find((x: any) => x.name === "English"),
    topic = s.topics.find((x: any) => x.subject_id === subject.id);
  await call(`/tasks/${t.id}`, "PATCH", {
    subject_id: subject.id,
    topic_id: topic.id,
    estimated: 30,
    bucket: "ENGLISH",
  });
  const saved = (await db.query("SELECT * FROM tasks WHERE id=$1", [t.id]))
    .rows[0];
  assert.equal(saved.subject_id, subject.id);
  assert.equal(saved.topic_id, topic.id);
  assert.equal(saved.estimated, 30);
  assert.ok(saved.remaining > 24.9 && saved.remaining < 25.1);
  await call(`/tasks/${t.id}/action`, "POST", { action: "start" });
  await call(`/tasks/${t.id}/action`, "POST", { action: "complete" });
  assert.equal(
    (
      await db.query(
        "SELECT * FROM reviews WHERE session_id IN (SELECT id FROM sessions WHERE task_id=$1)",
        [t.id],
      )
    ).rowCount,
    1,
  );
  const live = await call(
    "/tasks",
    "POST",
    { title: "v03 fill estimate while running" },
    201,
  );
  await call(`/tasks/${live.id}/action`, "POST", { action: "start" });
  await db.query(
    "UPDATE intervals SET start_at=now()-interval '35 minutes' WHERE session_id IN (SELECT id FROM sessions WHERE task_id=$1) AND end_at IS NULL",
    [live.id],
  );
  await call(`/tasks/${live.id}`, "PATCH", { estimated: 60 });
  const wire = await fetch(base + "/api/state", {
    headers: { Cookie: cookie },
  }).then((r) => r.json());
  const balance = wire.tasks.find((x: any) => x.id === live.id).remaining;
  assert.ok(balance > 24.9 && balance < 25.1);
  assert.ok(taskActual(wire, live.id, Date.parse(wire.now)) >= 34.9);
  await call(`/tasks/${live.id}/action`, "POST", { action: "pause" });
  await call(`/tasks/${live.id}/action`, "POST", { action: "stop" });
});

test("v0.3 fixed reminders track plans atomically, opt out, invalidate claims and preserve manual reminders", async () => {
  await login();
  const t = await call("/tasks", "POST", { title: "v03 fixed reminder" }, 201);
  const url = `/tasks/${t.id}/plan`;
  const fixed = { level: "FIXED", on_date: "2030-10-01", fixed_time: "20:00" };
  const reminder = async () =>
    (await db.query("SELECT * FROM reminders WHERE task_id=$1", [t.id]))
      .rows[0];
  const plans = async () =>
    (
      await db.query(
        "SELECT * FROM task_events WHERE task_id=$1 AND kind='PLAN_CHANGED'",
        [t.id],
      )
    ).rows;
  await call(url, "PUT", fixed);
  const first = await reminder();
  assert.equal(first.source, "fixed");
  assert.equal(first.due_at.toISOString(), "2030-10-01T12:00:00.000Z");
  await call(url, "PUT", fixed);
  assert.equal((await reminder()).id, first.id);
  assert.equal((await plans()).length, 1);
  // A claimed stale reminder must be rejected after a plan change.
  const token = crypto.randomUUID();
  await db.query(
    "UPDATE reminders SET claim_token=$2,status='sending',claimed_at=now() WHERE id=$1",
    [first.id, token],
  );
  await call(url, "PUT", { ...fixed, fixed_time: "20:30" });
  assert.equal(
    (await reminder()).due_at.toISOString(),
    "2030-10-01T12:30:00.000Z",
  );
  await call(
    `/reminders/${first.id}/validate`,
    "POST",
    { claimToken: token },
    404,
  );
  await call(url, "PUT", {
    ...fixed,
    fixed_time: "20:30",
    remind_at_start: false,
  });
  assert.equal(await reminder(), undefined);
  assert.equal((await plans()).length, 2);
  await call(url, "PUT", { ...fixed, fixed_time: "21:00" });
  assert.equal(await reminder(), undefined);
  await call(url, "PUT", { ...fixed, remind_at_start: true });
  assert.ok(await reminder());
  await call(url, "PUT", { level: "WEEK", on_date: "2030-10-01" });
  assert.equal(await reminder(), undefined);
  await call(`/tasks/${t.id}/reminder`, "PUT", {
    due_at: "2030-10-01T13:00:00Z",
  });
  const manual = await reminder();
  assert.equal(manual.source, "manual");
  await call(url, "PUT", { level: "DAY", on_date: "2030-10-02" });
  assert.equal((await reminder()).id, manual.id);
  await call(url, "PUT", fixed);
  await call(`/tasks/${t.id}/reminder`, "PUT", {
    due_at: new Date(Date.now() + 30 * 60000).toISOString(),
  });
  assert.equal((await reminder()).source, "manual");
  assert.equal(
    (
      await db.query("SELECT remind_at_start FROM plans WHERE task_id=$1", [
        t.id,
      ])
    ).rows[0].remind_at_start,
    false,
  );
  // Start on another day moves FIXED to today with its time and linked reminder.
  await call(url, "PUT", { ...fixed, remind_at_start: true });
  await call(`/tasks/${t.id}/action`, "POST", { action: "start" });
  const startedPlan = (
    await db.query("SELECT * FROM plans WHERE task_id=$1", [t.id])
  ).rows[0];
  assert.equal(startedPlan.level, "FIXED");
  assert.equal(startedPlan.on_date, isoDay());
  assert.equal(startedPlan.fixed_time, "20:00");
  assert.equal(startedPlan.remind_at_start, true);
  assert.equal(
    (await reminder()).due_at.toISOString(),
    new Date(`${isoDay()}T20:00:00+08:00`).toISOString(),
  );
  await call(url, "PUT", { level: "WEEK", on_date: "2030-10-08" });
  const current = (
    await db.query(
      "SELECT * FROM sessions WHERE task_id=$1 AND state='RUNNING'",
      [t.id],
    )
  ).rows;
  assert.equal(current.length, 1);
  const before = (await plans()).length;
  await call(url, "PUT", { level: "WEEK", on_date: "2030-10-08" });
  assert.equal((await plans()).length, before);
  await call(`/tasks/${t.id}/action`, "POST", { action: "complete" });
});

test("v0.3 follow-up and do-again create independent tasks without copying history", async () => {
  await login();
  const s = await call("/state");
  const subject = s.subjects.find((x: any) => x.name === "Chinese"),
    topic = s.topics.find((x: any) => x.subject_id === subject.id);
  const t = await call(
    "/tasks",
    "POST",
    {
      title: "v03 original",
      subject_id: subject.id,
      topic_id: topic.id,
      estimated: 45,
      is_review: false,
      note: "original only",
      subtasks: ["done"],
    },
    201,
  );
  await call(`/tasks/${t.id}/copy`, "POST", { mode: "again" }, 400);
  await call(`/tasks/${t.id}/action`, "POST", { action: "start" });
  const sub = (
    await db.query("SELECT id FROM subtasks WHERE task_id=$1", [t.id])
  ).rows[0];
  await call(`/subtasks/${sub.id}`, "PATCH", { completed: true });
  await call(`/tasks/${t.id}/reminder`, "PUT", {
    due_at: "2030-10-01T13:00:00Z",
  });
  await call(`/tasks/${t.id}/action`, "POST", { action: "complete" });
  const original = async () => ({
    task: (await db.query("SELECT * FROM tasks WHERE id=$1", [t.id])).rows,
    events: (
      await db.query("SELECT * FROM task_events WHERE task_id=$1 ORDER BY id", [
        t.id,
      ])
    ).rows,
    sessions: (
      await db.query("SELECT * FROM sessions WHERE task_id=$1 ORDER BY id", [
        t.id,
      ])
    ).rows,
  });
  const before = await original();
  await call(`/tasks/${t.id}/copy`, "POST", { mode: "follow-up" }, 400);
  const follow = await call(
    `/tasks/${t.id}/copy`,
    "POST",
    { mode: "follow-up", title: "Redo Q4, Q7" },
    201,
  );
  const again = await call(
    `/tasks/${t.id}/copy`,
    "POST",
    { mode: "again" },
    201,
  );
  assert.equal(follow.title, "Redo Q4, Q7");
  assert.equal(follow.estimated, null);
  assert.equal(again.title, t.title);
  assert.equal(again.estimated, 45);
  assert.equal(again.remaining, 45);
  assert.equal(again.is_review, false);
  assert.equal(follow.is_review, false);
  for (const copy of [follow, again]) {
    assert.notEqual(copy.id, t.id);
    assert.equal(copy.status, "TODO");
    assert.equal(copy.subject_id, subject.id);
    assert.equal(copy.topic_id, topic.id);
    assert.equal(copy.completed_at, null);
    assert.equal(copy.note, "");
    assert.equal(
      (await db.query("SELECT level FROM plans WHERE task_id=$1", [copy.id]))
        .rows[0].level,
      "UNSCHEDULED",
    );
    for (const table of ["sessions", "reminders", "subtasks"])
      assert.equal(
        (await db.query(`SELECT * FROM ${table} WHERE task_id=$1`, [copy.id]))
          .rowCount,
        0,
      );
    assert.deepEqual(
      (
        await db.query("SELECT kind FROM task_events WHERE task_id=$1", [
          copy.id,
        ])
      ).rows,
      [{ kind: "CREATED" }],
    );
  }
  assert.deepEqual(await original(), before);
});

test("v0.3 archive search covers older pages and literal symbols for completed and cancelled tasks", async () => {
  await login();
  const ids: string[] = [];
  for (const status of ["COMPLETED", "CANCELLED"]) {
    const t = await call(
      "/tasks",
      "POST",
      { title: `v03 NeedLe%_ ${status}` },
      201,
    );
    ids.push(t.id);
    await call(`/tasks/${t.id}/action`, "POST", {
      action: status === "COMPLETED" ? "complete" : "cancel",
    });
  }
  // Newer filler forces each target out of page one, without editing immutable event rows.
  await db.query(
    "INSERT INTO tasks(title,subject_id,estimated,remaining,bucket,status,completed_at,cancelled_at) SELECT 'v03 filler '||n,NULL,NULL,0,'FLEXIBLE',status,CASE WHEN status='COMPLETED' THEN now() END,CASE WHEN status='CANCELLED' THEN now() END FROM generate_series(1,35) n CROSS JOIN (VALUES ('COMPLETED'),('CANCELLED')) x(status)",
  );
  for (const [i, status] of ["COMPLETED", "CANCELLED"].entries()) {
    const first = await call(`/history/archive?status=${status}`);
    assert.ok(!first.items.some((x: any) => x.id === ids[i]));
    assert.equal(first.hasMore, true);
    const found = await call(
      `/history/archive?status=${status}&search=${encodeURIComponent("needle%_")}`,
    );
    assert.deepEqual(
      found.items.map((x: any) => x.id),
      [ids[i]],
    );
    assert.equal(found.hasMore, false);
    const empty = await call(
      `/history/archive?status=${status}&search=${encodeURIComponent("' OR 1=1 --")}`,
    );
    assert.equal(empty.items.length, 0);
  }
});

test("capture saves the selected day atomically and rejects invalid dates", async () => {
  await login();
  for (const on_date of [undefined, null, isoDay(), "2026-09-09", "2026-10-03"]) {
    const t = await call("/tasks", "POST", { title: "Capture date verification", on_date }, 201);
    const p = (await db.query("SELECT * FROM plans WHERE task_id=$1", [t.id])).rows[0];
    assert.equal(p.level, on_date ? "DAY" : "UNSCHEDULED");
    assert.equal(p.on_date, on_date ?? null);
    assert.equal(p.fixed_time, null);
    assert.equal(t.estimated, null);
  }
  const before = Number((await db.query("SELECT count(*) n FROM tasks")).rows[0].n);
  for (const on_date of ["", "2026-02-30", "not-a-date"]) {
    await call("/tasks", "POST", { title: "Invalid capture", on_date }, 400);
  }
  await call("/tasks", "POST", { title: "Rolled back capture", on_date: isoDay(), subject_id: "00000000-0000-4000-8000-000000000000" }, 400);
  assert.equal(Number((await db.query("SELECT count(*) n FROM tasks")).rows[0].n), before);
});

test("capture can create a fixed plan and its linked reminder atomically", async () => {
  await login();
  const t = await call(
    "/tasks",
    "POST",
    { title: "Fixed capture reminder", on_date: "2030-10-01", fixed_time: "20:00" },
    201,
  );
  const plan = (await db.query("SELECT * FROM plans WHERE task_id=$1", [t.id])).rows[0];
  const reminder = (await db.query("SELECT * FROM reminders WHERE task_id=$1", [t.id])).rows[0];
  assert.equal(plan.level, "FIXED");
  assert.equal(plan.fixed_time, "20:00");
  assert.equal(plan.remind_at_start, true);
  assert.equal(reminder.source, "fixed");
  assert.equal(new Date(reminder.due_at).toISOString(), "2030-10-01T12:00:00.000Z");
  const silent = await call(
    "/tasks",
    "POST",
    { title: "Fixed capture without reminder", on_date: "2030-10-01", fixed_time: "10:00", remind_at_start: false },
    201,
  );
  assert.equal(
    (await db.query("SELECT count(*) n FROM reminders WHERE task_id=$1", [silent.id])).rows[0].n,
    "0",
  );
});

test("starting a FIXED task from another day keeps FIXED, its time and linked reminder", async () => {
  await login();
  const today = isoDay();
  const planOf = async (id: string) =>
    (await db.query("SELECT * FROM plans WHERE task_id=$1", [id])).rows[0];
  const reminderOf = async (id: string) =>
    (await db.query("SELECT * FROM reminders WHERE task_id=$1", [id])).rows[0];
  const linked = await call(
    "/tasks",
    "POST",
    { title: "Overdue fixed linked", on_date: addDays(today, -2), fixed_time: "07:15" },
    201,
  );
  await call(`/tasks/${linked.id}/action`, "POST", { action: "start" });
  const p = await planOf(linked.id);
  assert.deepEqual(
    [p.level, p.on_date, p.fixed_time, p.remind_at_start],
    ["FIXED", today, "07:15", true],
  );
  const r = await reminderOf(linked.id);
  const due = new Date(`${today}T07:15:00+08:00`);
  assert.equal(r.source, "fixed");
  assert.equal(r.due_at.toISOString(), due.toISOString());
  // Already started, so a reminder time that has passed today does not notify again.
  assert.equal(r.status, due.getTime() <= Date.now() ? "delivered" : "pending");
  await call(`/tasks/${linked.id}/action`, "POST", { action: "stop" });

  const silent = await call(
    "/tasks",
    "POST",
    {
      title: "Future fixed without linked reminder",
      on_date: addDays(today, 3),
      fixed_time: "21:40",
      remind_at_start: false,
    },
    201,
  );
  const manualDue = new Date(Date.now() + 86400000).toISOString();
  await call(`/tasks/${silent.id}/reminder`, "PUT", { due_at: manualDue });
  await call(`/tasks/${silent.id}/action`, "POST", { action: "start" });
  const q = await planOf(silent.id);
  assert.deepEqual(
    [q.level, q.on_date, q.fixed_time, q.remind_at_start],
    ["FIXED", today, "21:40", false],
  );
  const manual = await reminderOf(silent.id);
  assert.equal(manual.source, "manual");
  assert.equal(manual.due_at.toISOString(), manualDue);
  await call(`/tasks/${silent.id}/action`, "POST", { action: "stop" });

  const day = await call(
    "/tasks",
    "POST",
    { title: "Overdue day task", on_date: addDays(today, -1) },
    201,
  );
  await call(`/tasks/${day.id}/action`, "POST", { action: "start" });
  const d = await planOf(day.id);
  assert.deepEqual([d.level, d.on_date, d.fixed_time], ["DAY", today, null]);
  await call(`/tasks/${day.id}/action`, "POST", { action: "stop" });
  for (const x of [linked, silent, day])
    await call(`/tasks/${x.id}/action`, "POST", { action: "cancel" });
});

test("選入今天 payload keeps a FIXED task's time and moves its linked reminder to today", async () => {
  await login();
  const today = isoDay();
  const t = await call(
    "/tasks",
    "POST",
    { title: "Fixed choose today", on_date: addDays(today, 5), fixed_time: "19:30" },
    201,
  );
  const before = (await db.query("SELECT * FROM reminders WHERE task_id=$1", [t.id])).rows[0];
  // Mirrors planTask(t, "DAY") in src/main.tsx for a FIXED plan.
  await call(`/tasks/${t.id}/plan`, "PUT", {
    level: "FIXED",
    on_date: today,
    fixed_time: "19:30",
    remind_at_start: true,
  });
  const p = (await db.query("SELECT * FROM plans WHERE task_id=$1", [t.id])).rows[0];
  assert.deepEqual(
    [p.level, p.on_date, p.fixed_time, p.remind_at_start],
    ["FIXED", today, "19:30", true],
  );
  const r = (await db.query("SELECT * FROM reminders WHERE task_id=$1", [t.id])).rows[0];
  assert.equal(r.source, "fixed");
  assert.notEqual(r.id, before.id);
  assert.equal(r.due_at.toISOString(), new Date(`${today}T19:30:00+08:00`).toISOString());

  // An opted-out FIXED task stays opted out when moved to today.
  await call(`/tasks/${t.id}/plan`, "PUT", {
    level: "FIXED",
    on_date: addDays(today, 1),
    fixed_time: "19:30",
    remind_at_start: false,
  });
  await call(`/tasks/${t.id}/plan`, "PUT", {
    level: "FIXED",
    on_date: today,
    fixed_time: "19:30",
    remind_at_start: false,
  });
  const silent = (await db.query("SELECT * FROM plans WHERE task_id=$1", [t.id])).rows[0];
  assert.deepEqual([silent.level, silent.remind_at_start], ["FIXED", false]);
  assert.equal(
    (await db.query("SELECT count(*) n FROM reminders WHERE task_id=$1", [t.id])).rows[0].n,
    "0",
  );
  await call(`/tasks/${t.id}/action`, "POST", { action: "cancel" });
});

test("overdue DAY/FIXED tasks are in the Today snapshot but outside today's capacity", async () => {
  await login();
  const today = isoDay();
  const created = [
    await call("/tasks", "POST", { title: "Overdue DAY snapshot", on_date: addDays(today, -3), estimated: 25 }, 201),
    await call(
      "/tasks",
      "POST",
      { title: "Overdue FIXED snapshot", on_date: addDays(today, -1), fixed_time: "08:00", estimated: 35 },
      201,
    ),
  ];
  const done = await call("/tasks", "POST", { title: "Overdue but completed", on_date: addDays(today, -1) }, 201);
  await call(`/tasks/${done.id}/action`, "POST", { action: "complete" });
  const r = await fetch(base + "/api/state", { headers: { Cookie: cookie } });
  assert.equal(r.status, 200);
  const state = await r.json();
  const now = Date.parse(state.now);
  const ids = overdueTasks(state, today).map((t) => t.id);
  for (const t of created) assert.ok(ids.includes(t.id));
  assert.ok(!ids.includes(done.id));
  assert.ok(
    ids.indexOf(created[0].id) < ids.indexOf(created[1].id),
    "older original dates come first",
  );
  const flex = capacity(state, today, "FLEXIBLE", now);
  assert.ok(!flex.planned.some((t) => created.some((x) => x.id === t.id)));
  for (const t of created)
    await call(`/tasks/${t.id}/action`, "POST", { action: "cancel" });
});

test("history search filters task events and reviews literally, combined with subject and period", async () => {
  await login();
  const state = await call("/state");
  const english = state.subjects.find((x: any) => x.name === "English");
  const other = state.subjects.find((x: any) => x.name !== "English");
  const topic = state.topics.find((x: any) => x.subject_id === english.id);
  const target = await call(
    "/tasks",
    "POST",
    { title: "History FindMe%_ essay", subject_id: english.id, bucket: "ENGLISH" },
    201,
  );
  const decoy = await call(
    "/tasks",
    "POST",
    { title: "History findme essay", subject_id: other.id },
    201,
  );
  await call(`/tasks/${target.id}/action`, "POST", { action: "start" });
  await call(`/tasks/${target.id}/action`, "POST", { action: "complete" });
  const search = (q: string) => "&search=" + encodeURIComponent(q);

  const found = await call("/history/tasks?period=week" + search("findme%_"));
  assert.ok(found.items.length > 0);
  assert.ok(found.items.every((e: any) => e.task_id === target.id));
  assert.ok(found.items.some((e: any) => e.kind === "SESSION_STARTED"));
  assert.ok(found.items.some((e: any) => e.kind === "COMPLETED"));
  const both = await call("/history/tasks?period=all" + search("FINDME"));
  assert.ok(both.items.some((e: any) => e.task_id === decoy.id));
  const bySubject = await call(
    `/history/tasks?subject=${other.id}` + search("findme"),
  );
  assert.ok(bySubject.items.length > 0);
  assert.ok(bySubject.items.every((e: any) => e.task_id === decoy.id));
  assert.equal(
    (await call("/history/tasks?" + search("' OR 1=1 --").slice(1))).items.length,
    0,
  );
  const archived = await call(
    `/history/archive?status=COMPLETED&subject=${english.id}` + search("findme%_"),
  );
  assert.deepEqual(
    archived.items.map((x: any) => x.id),
    [target.id],
  );

  const reviewedAt = new Date().toISOString();
  await call("/reviews", "POST", {
    subject_id: english.id,
    topic_id: topic.id,
    reviewed_at: reviewedAt,
    duration: 15,
    note: "Paper 2 NoteNeedle_% draft",
  }, 201);
  const byNote = await call("/history/reviews?" + search("noteneedle_%").slice(1));
  assert.equal(byNote.items.length, 1);
  assert.equal(byNote.items[0].note, "Paper 2 NoteNeedle_% draft");
  const byTopic = await call(
    `/history/reviews?subject=${english.id}` + search(topic.name.toUpperCase()),
  );
  assert.ok(byTopic.items.length > 0);
  assert.ok(byTopic.items.every((r: any) => r.topic_id === topic.id));
  assert.equal(
    (await call(`/history/reviews?subject=${other.id}` + search("noteneedle"))).items.length,
    0,
  );
  await call("/history/tasks?search=" + "x".repeat(201), "GET", undefined, 400);
  await call(`/tasks/${decoy.id}/action`, "POST", { action: "cancel" });
});

test("weekly picker and Today quick buttons send plans the server stores as intended", async () => {
  await login();
  const today = isoDay();
  const planOf = async (id: string) =>
    (await db.query("SELECT * FROM plans WHERE task_id=$1", [id])).rows[0];
  const loose = await call("/tasks", "POST", { title: "Picker unscheduled" }, 201);
  const weekly = await call("/tasks", "POST", { title: "Picker weekly" }, 201);
  // 本週 quick button: WEEK with today's date is normalised to Monday.
  await call(`/tasks/${weekly.id}/plan`, "PUT", { level: "WEEK", on_date: today });
  const w = await planOf(weekly.id);
  assert.equal(w.level, "WEEK");
  const monday = (() => {
    const n = new Date(`${today}T12:00:00+08:00`).getUTCDay();
    return addDays(today, -((n + 6) % 7));
  })();
  assert.equal(w.on_date, monday);
  // 安排任務到這天 / 明天 assign a specific date at DAY level.
  const target = addDays(monday, 4);
  for (const t of [loose, weekly]) {
    await call(`/tasks/${t.id}/plan`, "PUT", { level: "DAY", on_date: target });
    const p = await planOf(t.id);
    assert.deepEqual([p.level, p.on_date, p.fixed_time], ["DAY", target, null]);
  }
  await call(`/tasks/${loose.id}/plan`, "PUT", { level: "DAY", on_date: addDays(today, 1) });
  assert.equal((await planOf(loose.id)).on_date, addDays(today, 1));
  for (const t of [loose, weekly])
    await call(`/tasks/${t.id}/action`, "POST", { action: "cancel" });
});


test("locale can switch between Traditional Chinese and English", async () => {
  await login();
  let state = await call("/state");
  assert.ok(["zh-Hant", "en"].includes(state.locale));
  await call("/locale", "PUT", { locale: "en" });
  state = await call("/state");
  assert.equal(state.locale, "en");
  await call("/locale", "PUT", { locale: "zh-Hant" });
  state = await call("/state");
  assert.equal(state.locale, "zh-Hant");
  await call("/locale", "PUT", { locale: "fr" }, 400);
});

test("exams group existing tasks with CRUD, linking, cascade and snapshot summaries", async () => {
  await login();
  const migration = await readFile(
    new URL("../server/migrations/006-exams.sql", import.meta.url),
    "utf8",
  );
  await db.query(migration);
  await db.query(migration);

  assert.equal((await fetch(base + "/api/exams")).status, 401);
  const cross = await fetch(base + "/api/exams", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Cookie: cookie,
      Origin: "https://attacker.invalid",
    },
    body: JSON.stringify({ title: "cross-site" }),
  });
  assert.equal(cross.status, 403);

  const state = await call("/state");
  const chinese = state.subjects.find((x: any) => x.name === "Chinese");
  const biology = state.subjects.find((x: any) => x.name === "Biology");
  const classical = state.topics.find(
    (x: any) => x.subject_id === chinese.id && x.name === "Classical Chinese",
  );
  const writing = state.topics.find(
    (x: any) => x.subject_id === chinese.id && x.name === "Writing",
  );
  await call("/exams", "POST", {}, 400);
  await call("/exams", "POST", { title: "   " }, 400);
  await call("/exams", "POST", { title: "x", exam_date: "2027-02-30" }, 400);
  await call(
    "/exams",
    "POST",
    { title: "x", subject_id: "00000000-0000-4000-8000-000000000000" },
    400,
  );

  const prefix = "Exam-" + Date.now();
  const fresh = await call(
    "/topics",
    "POST",
    { subject_id: chinese.id, name: prefix + " 新課題" },
    201,
  );
  const exam = await call(
    "/exams",
    "POST",
    {
      title: prefix + " 中文卷一",
      exam_date: "2027-01-04",
      subject_id: chinese.id,
      note: "  ",
    },
    201,
  );
  assert.equal(exam.status, "active");
  assert.equal(exam.note, null);
  assert.deepEqual(exam.task_ids, []);
  assert.equal(exam.task_count, 0);
  assert.equal(exam.logged, 0);

  const make = (title: string, extras = {}) =>
    call("/tasks", "POST", { title: prefix + " " + title, ...extras }, 201);
  const t1 = await make("文言文", {
    subject_id: chinese.id,
    topic_id: classical.id,
    estimated: 60,
  });
  const t2 = await make("Genetics", { subject_id: biology.id, estimated: 30 });
  const t3 = await make("未分類");
  const missing = "00000000-0000-4000-8000-000000000000";

  assert.equal(
    (await call(`/exams/${exam.id}/tasks`, "POST", { task_id: t1.id }, 201))
      .linked,
    true,
  );
  await call(`/exams/${exam.id}/tasks`, "POST", { task_id: t2.id }, 201);
  await call(`/exams/${exam.id}/tasks`, "POST", { task_id: t3.id }, 201);
  const again = await call(
    `/exams/${exam.id}/tasks`,
    "POST",
    { task_id: t1.id },
    200,
  );
  assert.equal(again.linked, false);
  await call(`/exams/${exam.id}/tasks`, "POST", { task_id: missing }, 404);
  await call(`/exams/${missing}/tasks`, "POST", { task_id: t1.id }, 404);
  await call(`/exams/${exam.id}/tasks`, "POST", { task_id: "nope" }, 400);
  await call(`/exams/${exam.id}/tasks`, "POST", {}, 400);

  const captured = await call(
    `/exams/${exam.id}/tasks`,
    "POST",
    { title: prefix + " 範文", subject_id: chinese.id, estimated: 45 },
    201,
  );
  assert.equal(captured.created, true);
  const capturedRow = (
    await db.query(
      "SELECT t.*,p.level FROM tasks t JOIN plans p ON p.task_id=t.id WHERE t.id=$1",
      [captured.task_id],
    )
  ).rows[0];
  assert.equal(capturedRow.level, "UNSCHEDULED");
  assert.equal(capturedRow.status, "TODO");
  assert.equal(capturedRow.remaining, 45);
  assert.equal(
    (
      await db.query("SELECT kind FROM task_events WHERE task_id=$1", [
        captured.task_id,
      ])
    ).rows.map((r) => r.kind).join(","),
    "CREATED",
  );
  await call(
    `/exams/${exam.id}/tasks`,
    "POST",
    { title: prefix + " bad", topic_id: classical.id },
    400,
  );
  const english = state.subjects.find((x: any) => x.system_key === "english");
  await call("/subjects/" + english.id, "PATCH", { name: prefix + " 英文" });
  try {
    const renamed = await call(
      `/exams/${exam.id}/tasks`,
      "POST",
      { title: prefix + " Paper 1", subject_id: english.id },
      201,
    );
    const spoofed = await call(
      `/exams/${exam.id}/tasks`,
      "POST",
      { title: prefix + " Bio", subject_id: biology.id, bucket: "ENGLISH" },
      201,
    );
    const buckets = (
      await db.query(
        "SELECT id,bucket FROM tasks WHERE id=ANY($1::uuid[])",
        [[renamed.task_id, spoofed.task_id]],
      )
    ).rows;
    assert.equal(
      buckets.find((r) => r.id === renamed.task_id).bucket,
      "ENGLISH",
    );
    assert.equal(
      buckets.find((r) => r.id === spoofed.task_id).bucket,
      "FLEXIBLE",
    );
    await call(`/exams/${exam.id}/tasks/${renamed.task_id}`, "DELETE");
    await call(`/exams/${exam.id}/tasks/${spoofed.task_id}`, "DELETE");
  } finally {
    await call("/subjects/" + english.id, "PATCH", { name: english.name });
  }

  const wire = await (
    await fetch(base + "/api/state", { headers: { Cookie: cookie } })
  ).json();
  let summary = wire.exams.find((x: any) => x.id === exam.id);
  assert.deepEqual(summary.task_ids, [t1.id, t2.id, t3.id, captured.task_id]);
  assert.equal(summary.task_count, 4);
  assert.equal(summary.done_count, 0);
  assert.ok(wire.tasks.some((t: any) => t.id === captured.task_id));
  const listed = (await call("/exams")).items.find((x: any) => x.id === exam.id);
  assert.deepEqual(listed, summary);

  await call("/tasks/" + t1.id + "/action", "POST", { action: "start" });
  const sid = (
    await db.query("SELECT id FROM sessions WHERE task_id=$1", [t1.id])
  ).rows[0].id;
  await db.query(
    "UPDATE intervals SET start_at=$2 WHERE session_id=$1 AND end_at IS NULL",
    [sid, new Date(Date.now() - 20 * 60000)],
  );
  await call("/tasks/" + t1.id + "/action", "POST", { action: "complete" });
  await call("/tasks/" + t3.id + "/action", "POST", { action: "cancel" });

  const detail = await call("/exams/" + exam.id);
  assert.equal(detail.exam.task_count, 3);
  assert.equal(detail.exam.done_count, 1);
  assert.ok(detail.exam.logged >= 20 && detail.exam.logged < 20.2);
  assert.ok(detail.totals[t1.id] >= 20 && detail.totals[t1.id] < 20.2);
  assert.deepEqual(
    detail.tasks.map((t: any) => [t.id, t.status]),
    [
      [t1.id, "COMPLETED"],
      [t2.id, "TODO"],
      [t3.id, "CANCELLED"],
      [captured.task_id, "TODO"],
    ],
  );
  const chineseCoverage = detail.coverage.find(
    (x: any) => x.subject_id === chinese.id,
  );
  assert.ok(chineseCoverage.last_at);
  assert.equal(chineseCoverage.open_count, 1);
  const topicIds = chineseCoverage.topics.map((x: any) => x.topic_id);
  for (const topic of [writing, classical, fresh])
    assert.ok(topicIds.includes(topic.id));
  assert.equal(
    chineseCoverage.topics.find((x: any) => x.topic_id === fresh.id).last_at,
    null,
  );
  const lastAts = chineseCoverage.topics.map((x: any) => x.last_at);
  const never = lastAts.filter((x: any) => x === null).length;
  assert.ok(lastAts.slice(0, never).every((x: any) => x === null));
  const studied = lastAts.slice(never);
  assert.deepEqual(studied, [...studied].sort());
  assert.ok(
    chineseCoverage.topics.find((x: any) => x.topic_id === classical.id)
      .last_at,
  );
  const biologyCoverage = detail.coverage.find(
    (x: any) => x.subject_id === biology.id,
  );
  assert.equal(biologyCoverage.open_count, 1);
  assert.deepEqual(biologyCoverage.topics, []);
  await call("/exams/" + missing, "GET", undefined, 404);

  const before = (await db.query("SELECT * FROM exams WHERE id=$1", [exam.id]))
    .rows[0];
  const patched = await call("/exams/" + exam.id, "PATCH", {
    note: "Paper 1 + 2",
  });
  assert.equal(patched.note, "Paper 1 + 2");
  assert.equal(patched.title, exam.title);
  assert.equal(patched.exam_date, "2027-01-04");
  assert.equal(patched.subject_id, chinese.id);
  assert.ok(new Date(patched.updated_at) > before.updated_at);
  const archived = await call("/exams/" + exam.id, "PATCH", {
    status: "archived",
    exam_date: null,
    subject_id: null,
    title: prefix + " 中文（已考）",
  });
  assert.equal(archived.status, "archived");
  assert.equal(archived.exam_date, null);
  assert.equal(archived.subject_id, null);
  await call("/exams/" + exam.id, "PATCH", { status: "done" }, 400);
  await call("/exams/" + exam.id, "PATCH", { exam_date: "01/04/2027" }, 400);
  await call("/exams/" + missing, "PATCH", { note: "x" }, 404);

  await call(`/exams/${exam.id}/tasks/${t2.id}`, "DELETE");
  await call(`/exams/${exam.id}/tasks/${t2.id}`, "DELETE", undefined, 404);
  assert.equal(
    (await db.query("SELECT status FROM tasks WHERE id=$1", [t2.id])).rows[0]
      .status,
    "TODO",
  );

  const other = await call("/exams", "POST", { title: prefix + " Bio" }, 201);
  await call(`/exams/${other.id}/tasks`, "POST", { task_id: t2.id }, 201);
  await call(`/exams/${other.id}/tasks`, "POST", { task_id: t1.id }, 201);
  summary = (await call("/exams")).items.find((x: any) => x.id === exam.id);
  assert.ok(summary.task_ids.includes(t1.id));
  await call("/exams/" + other.id, "DELETE");
  await call("/exams/" + other.id, "DELETE", undefined, 404);
  assert.equal(
    (await db.query("SELECT 1 FROM exam_tasks WHERE exam_id=$1", [other.id]))
      .rowCount,
    0,
  );
  assert.equal(
    (
      await db.query("SELECT 1 FROM tasks WHERE id=ANY($1::uuid[])", [
        [t1.id, t2.id],
      ])
    ).rowCount,
    2,
  );
  const cascades = (
    await db.query(
      "SELECT confrelid::regclass::text AS target,confdeltype FROM pg_constraint WHERE conrelid='exam_tasks'::regclass AND contype='f' ORDER BY 1",
    )
  ).rows;
  assert.deepEqual(cascades, [
    { target: "exams", confdeltype: "c" },
    { target: "tasks", confdeltype: "c" },
  ]);
  await call("/exams/" + exam.id, "DELETE");
  assert.equal(
    (await call("/state")).exams.some((x: any) => x.id === exam.id),
    false,
  );
});

test("password can be changed and other sessions are revoked", async () => {
  await login();
  const oldPassword = process.env.TEST_PASSWORD!;
  const nextPassword = "changed-password-v03-test";
  await call("/auth/password", "POST", {
    current_password: oldPassword,
    new_password: nextPassword,
  });
  // Current cookie remains valid.
  await call("/state");
  // Old password no longer works for new login.
  const bad = await fetch(base + "/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ password: oldPassword }),
  });
  assert.equal(bad.status, 401);
  // New password works.
  const good = await fetch(base + "/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ password: nextPassword }),
  });
  assert.equal(good.status, 200);
  const newCookie = good.headers.get("set-cookie")!.split(";")[0];
  // Restore original test password for later tests.
  const restore = await fetch(base + "/api/auth/password", {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: newCookie },
    body: JSON.stringify({
      current_password: nextPassword,
      new_password: oldPassword,
    }),
  });
  assert.equal(restore.status, 200);
  cookie = "";
  await login();
});

test("subjects and topics can be renamed, recoloured and only deleted when unused", async () => {
  await login();
  const tag = "Cat-" + Date.now();
  const created = await call("/subjects", "POST", { name: tag }, 201);
  assert.equal(created.color, "green");
  assert.equal(created.system_key, null);
  const renamed = await call("/subjects/" + created.id, "PATCH", {
    name: tag + " 物理",
    color: "teal",
  });
  assert.equal(renamed.name, tag + " 物理");
  assert.equal(renamed.color, "teal");
  await call("/subjects/" + created.id, "PATCH", { color: "neon" }, 400);
  await call("/subjects/" + created.id, "PATCH", {}, 400);
  await call("/subjects/" + created.id, "PATCH", { name: "chinese" }, 409);
  const topic = await call(
    "/topics",
    "POST",
    { subject_id: created.id, name: "Mechanics" },
    201,
  );
  const spare = await call(
    "/topics",
    "POST",
    { subject_id: created.id, name: "Optics" },
    201,
  );
  assert.equal(
    (await call("/topics/" + topic.id, "PATCH", { name: "力學" })).name,
    "力學",
  );
  await call("/topics/" + topic.id, "PATCH", { name: "optics" }, 409);
  await call("/topics/" + topic.id, "PATCH", { name: " " }, 400);
  const used = await call(
    "/tasks",
    "POST",
    { title: tag + " task", subject_id: created.id, topic_id: topic.id },
    201,
  );
  const topicBlocked = await fetch(base + "/api/topics/" + topic.id, {
    method: "DELETE",
    headers: { Cookie: cookie },
  });
  assert.equal(topicBlocked.status, 409);
  assert.match((await topicBlocked.json()).error, /1 個任務/);
  await call("/subjects/" + created.id, "DELETE", undefined, 409);
  await call("/tasks/" + used.id + "/action", "POST", { action: "cancel" });
  // Cancelled tasks are still history, so the subject stays.
  await call("/subjects/" + created.id, "DELETE", undefined, 409);
  await call("/topics/" + spare.id, "DELETE");
  const state = await call("/state");
  assert.ok(!state.topics.some((x: any) => x.id === spare.id));
  assert.ok(state.topics.some((x: any) => x.id === topic.id));

  const empty = await call("/subjects", "POST", { name: tag + " empty" }, 201);
  await call("/topics", "POST", { subject_id: empty.id, name: "Unused" }, 201);
  await call("/subjects/" + empty.id, "DELETE");
  const after = await call("/state");
  assert.ok(!after.subjects.some((x: any) => x.id === empty.id));
  assert.ok(!after.topics.some((x: any) => x.subject_id === empty.id));
  await call("/subjects/" + crypto.randomUUID(), "DELETE", undefined, 404);
  await call("/topics/" + crypto.randomUUID(), "PATCH", { name: "x" }, 404);
});

test("English 120-minute reserve follows the stable subject key after renaming", async () => {
  await login();
  await db.query("TRUNCATE tasks,reviews CASCADE");
  const state = await call("/state");
  const english = state.subjects.find(
    (x: any) => x.system_key === ENGLISH_ROUTINE_KEY,
  );
  assert.ok(english, "existing English subject is backfilled with system_key");
  assert.equal(
    state.subjects.filter((x: any) => x.system_key === ENGLISH_ROUTINE_KEY)
      .length,
    1,
  );
  const original = { name: english.name, color: english.color };
  try {
    await call("/subjects/" + english.id, "DELETE", undefined, 409);
    await call("/routine", "PUT", {
      days: state.routine.days.map((d: any) => ({ ...d, english: 120 })),
    });
    await call("/subjects/" + english.id, "PATCH", {
      name: "英文 (DSE)",
      color: "rose",
    });
    // Restart-time migrations must neither resurrect "English" nor move the key.
    const { readFile } = await import("node:fs/promises");
    for (const file of [
      "schema.sql",
      "migrations/002-foundation.sql",
      "migrations/003-daily-workflow.sql",
      "migrations/004-settings-prefs.sql",
      "migrations/005-catalog.sql",
    ])
      await db.query(await readFile("server/" + file, "utf8"));
    const renamed = await call("/state");
    assert.ok(!renamed.subjects.some((x: any) => x.name === "English"));
    const again = renamed.subjects.find((x: any) => x.id === english.id);
    assert.equal(again.name, "英文 (DSE)");
    assert.equal(again.system_key, ENGLISH_ROUTINE_KEY);
    assert.equal(bucketForSubject(renamed.subjects, english.id), "ENGLISH");
    const chinese = renamed.subjects.find((x: any) => x.name === "Chinese");
    assert.equal(bucketForSubject(renamed.subjects, chinese.id), "FLEXIBLE");
    const routine = await call("/routine/start", "POST", {});
    assert.equal(routine.subject_id, english.id);
    assert.equal(routine.bucket, "ENGLISH");
    assert.equal(routine.estimated, 120);
    const captured = await call(
      "/tasks",
      "POST",
      {
        title: "renamed English capture",
        subject_id: english.id,
        estimated: 30,
        bucket: bucketForSubject(renamed.subjects, english.id),
      },
      201,
    );
    assert.equal(captured.bucket, "ENGLISH");
  } finally {
    await call("/subjects/" + english.id, "PATCH", original);
    await call("/routine", "PUT", state.routine);
  }
});

test("subtasks can be renamed and deleted only while the task is open", async () => {
  await login();
  const t = await call(
    "/tasks",
    "POST",
    { title: "subtask edits", estimated: 20, subtasks: ["甲", "乙", "丙"] },
    201,
  );
  const subs = async () =>
    (
      await db.query(
        "SELECT * FROM subtasks WHERE task_id=$1 ORDER BY position",
        [t.id],
      )
    ).rows;
  const [a, b] = await subs();
  await call("/subtasks/" + a.id, "PATCH", { title: "  甲（改）  " });
  await call("/subtasks/" + a.id, "PATCH", {}, 400);
  await call("/subtasks/" + a.id, "PATCH", { title: "" }, 400);
  await call("/subtasks/" + a.id, "PATCH", { completed: true });
  await call("/subtasks/" + b.id, "DELETE");
  await call("/subtasks/" + b.id, "DELETE", undefined, 404);
  const rows = await subs();
  assert.deepEqual(
    rows.map((x: any) => [x.title, x.completed]),
    [
      ["甲（改）", true],
      ["丙", false],
    ],
  );
  await call("/tasks/" + t.id, "PATCH", { is_review: false });
  assert.equal(
    (await db.query("SELECT is_review FROM tasks WHERE id=$1", [t.id])).rows[0]
      .is_review,
    false,
  );
  await call("/tasks/" + t.id + "/action", "POST", { action: "cancel" });
  await call("/subtasks/" + a.id, "PATCH", { title: "late" }, 400);
  await call("/subtasks/" + rows[1].id, "DELETE", undefined, 400);
});

test("follow-up copies keep the original review flag", async () => {
  await login();
  for (const is_review of [true, false]) {
    const t = await call(
      "/tasks",
      "POST",
      { title: "follow-up review " + is_review, estimated: 10, is_review },
      201,
    );
    await call(`/tasks/${t.id}/action`, "POST", { action: "start" });
    await call(`/tasks/${t.id}/action`, "POST", { action: "complete" });
    const follow = await call(
      `/tasks/${t.id}/copy`,
      "POST",
      { mode: "follow-up", title: "next " + is_review },
      201,
    );
    assert.equal(follow.is_review, is_review);
  }
});

test("local login accepts the 127.0.0.1 alias of a localhost origin", async () => {
  const alias = new URL(base);
  alias.hostname = "127.0.0.1";
  const attempt = (origin: string) =>
    fetch(base + "/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: origin },
      body: JSON.stringify({ password: process.env.TEST_PASSWORD }),
    });
  const ok = await attempt(alias.origin);
  assert.equal(ok.status, 200, JSON.stringify(await ok.json()));
  alias.port = String(Number(alias.port) + 1);
  const otherPort = await attempt(alias.origin);
  assert.equal(otherPort.status, 403);
  assert.equal((await otherPort.json()).error, "只接受本網站的操作");
  assert.equal((await attempt("http://evil.example")).status, 403);
});

test("review workspace schedules optional follow-ups and orders least-recently-reviewed topics", async () => {
  await login();
  const migration = await readFile(
    new URL("../server/migrations/008-review-cycle.sql", import.meta.url),
    "utf8",
  );
  await db.query(migration);
  await db.query(migration);

  assert.equal((await fetch(base + "/api/reviews/workspace")).status, 401);
  const cross = await fetch(base + "/api/reviews/schedule", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Cookie: cookie,
      Origin: "https://attacker.invalid",
    },
    body: JSON.stringify({
      subject_id: "00000000-0000-4000-8000-000000000001",
      on_date: isoDay(),
    }),
  });
  assert.equal(cross.status, 403);

  await call("/reviews/workspace?subject=not-a-uuid", "GET", undefined, 400);
  await call(
    "/reviews/workspace?subject=00000000-0000-4000-8000-000000000099",
    "GET",
    undefined,
    404,
  );
  await call("/reviews/schedule", "POST", {}, 400);
  await call("/reviews/schedule", "POST", { on_date: isoDay() }, 400);
  await call(
    "/reviews/schedule",
    "POST",
    { subject_id: "bad", on_date: isoDay() },
    400,
  );
  await call(
    "/reviews/schedule",
    "POST",
    {
      subject_id: "00000000-0000-4000-8000-000000000099",
      on_date: "2026-02-30",
    },
    400,
  );

  await db.query("TRUNCATE tasks,reviews CASCADE");
  const state = await call("/state");
  const chinese = state.subjects.find((x: any) => x.name === "Chinese");
  const biology = state.subjects.find((x: any) => x.name === "Biology");
  const writing = state.topics.find(
    (x: any) => x.subject_id === chinese.id && x.name === "Writing",
  );
  const classical = state.topics.find(
    (x: any) => x.subject_id === chinese.id && x.name === "Classical Chinese",
  );
  const english = state.subjects.find(
    (x: any) => x.system_key === ENGLISH_ROUTINE_KEY,
  );
  const originalEnglish = { name: english.name, color: english.color };

  await call(
    "/reviews",
    "POST",
    {
      subject_id: chinese.id,
      topic_id: writing.id,
      reviewed_at: "2026-09-01T10:00:00+08:00",
      duration: 20,
    },
    201,
  );
  await call(
    "/reviews",
    "POST",
    {
      subject_id: chinese.id,
      topic_id: classical.id,
      reviewed_at: "2026-09-05T10:00:00+08:00",
      duration: 20,
    },
    201,
  );

  const sessionTask = await call(
    "/tasks",
    "POST",
    {
      title: "Biology session for stale order",
      subject_id: biology.id,
      estimated: 15,
      is_review: false,
    },
    201,
  );
  await call(`/tasks/${sessionTask.id}/action`, "POST", { action: "start" });
  await db.query(
    "UPDATE intervals SET start_at=now()-interval '12 minutes' WHERE session_id IN (SELECT id FROM sessions WHERE task_id=$1)",
    [sessionTask.id],
  );
  await call(`/tasks/${sessionTask.id}/action`, "POST", { action: "stop" });

  const workspace = await call("/reviews/workspace");
  const writingRow = workspace.stale.find((x: any) => x.topic_id === writing.id);
  const classicalRow = workspace.stale.find(
    (x: any) => x.topic_id === classical.id,
  );
  const biologyRow = workspace.stale.find(
    (x: any) => x.subject_id === biology.id,
  );
  assert.ok(writingRow.last_review_at);
  assert.ok(classicalRow.last_review_at);
  assert.ok(classicalRow.last_at > writingRow.last_at);
  assert.ok(biologyRow.last_session_at);
  assert.ok(
    workspace.stale.findIndex((x: any) => x.topic_id === writing.id) <
      workspace.stale.findIndex((x: any) => x.topic_id === classical.id),
  );
  const never = workspace.stale.filter((x: any) => !x.last_at);
  const studied = workspace.stale.filter((x: any) => x.last_at);
  if (never.length && studied.length)
    assert.ok(
      workspace.stale.findIndex((x: any) => !x.last_at) <
        workspace.stale.findIndex((x: any) => x.last_at),
    );

  const filtered = await call("/reviews/workspace?subject=" + chinese.id);
  assert.ok(filtered.stale.every((x: any) => x.subject_id === chinese.id));

  const source = await call(
    "/tasks",
    "POST",
    {
      title: "Chinese writing practice",
      subject_id: chinese.id,
      topic_id: writing.id,
      estimated: 25,
      is_review: false,
    },
    201,
  );
  await call(`/tasks/${source.id}/action`, "POST", { action: "start" });
  await call(`/tasks/${source.id}/action`, "POST", { action: "complete" });
  const follow = await call(
    "/reviews/schedule",
    "POST",
    {
      task_id: source.id,
      on_date: addDays(isoDay(), 7),
      remind: true,
    },
    201,
  );
  assert.equal(follow.is_review, true);
  assert.equal(follow.subject_id, chinese.id);
  assert.equal(follow.topic_id, writing.id);
  assert.equal(follow.bucket, "FLEXIBLE");
  const followPlan = (
    await db.query("SELECT * FROM plans WHERE task_id=$1", [follow.id])
  ).rows[0];
  assert.equal(followPlan.level, "DAY");
  assert.equal(followPlan.on_date, addDays(isoDay(), 7));
  const reminder = (
    await db.query("SELECT * FROM reminders WHERE task_id=$1", [follow.id])
  ).rows[0];
  assert.ok(reminder);

  const todayReview = await call(
    "/reviews/schedule",
    "POST",
    {
      subject_id: chinese.id,
      topic_id: classical.id,
      on_date: isoDay(),
    },
    201,
  );
  const laterReview = await call(
    "/reviews/schedule",
    "POST",
    {
      subject_id: biology.id,
      on_date: addDays(isoDay(), 3),
    },
    201,
  );
  const loose = await call(
    "/reviews/schedule",
    "POST",
    {
      subject_id: chinese.id,
      topic_id: writing.id,
      on_date: null,
    },
    201,
  );
  const secondToday = await call(
    "/reviews/schedule",
    "POST",
    {
      subject_id: biology.id,
      on_date: isoDay(),
    },
    201,
  );
  const listed = await call("/reviews/workspace");
  assert.ok(listed.due.some((x: any) => x.id === todayReview.id));
  assert.ok(listed.due.some((x: any) => x.id === secondToday.id));
  assert.ok(listed.upcoming.some((x: any) => x.id === follow.id));
  assert.ok(listed.upcoming.some((x: any) => x.id === laterReview.id));
  assert.ok(listed.unscheduled.some((x: any) => x.id === loose.id));
  assert.equal(
    listed.due.find((x: any) => x.id === todayReview.id).is_review,
    true,
  );

  const mismatch = await call(
    "/reviews/schedule",
    "POST",
    {
      subject_id: biology.id,
      topic_id: writing.id,
      on_date: isoDay(),
    },
    400,
  );
  assert.match(mismatch.error, /Topic/);

  try {
    await call("/subjects/" + english.id, "PATCH", {
      name: "英文 (DSE)",
      color: "rose",
    });
    const renamed = await call(
      "/reviews/schedule",
      "POST",
      {
        subject_id: english.id,
        on_date: addDays(isoDay(), 3),
      },
      201,
    );
    assert.equal(renamed.bucket, "ENGLISH");
    assert.equal(renamed.is_review, true);
    assert.equal(
      bucketForSubject((await call("/state")).subjects, english.id),
      "ENGLISH",
    );
  } finally {
    await call("/subjects/" + english.id, "PATCH", originalEnglish);
  }
});

async function snapshot() {
  const r = await fetch(base + "/api/state", { headers: { Cookie: cookie } });
  assert.equal(r.status, 200);
  return r.json();
}

test("focus session notes, manual logs, adjustments and auth stay consistent", async () => {
  await login();
  const leftover = (await snapshot()).sessions.find((x: any) =>
    ["RUNNING", "PAUSED"].includes(x.state),
  );
  if (leftover)
    await call("/tasks/" + leftover.task_id + "/action", "POST", {
      action: "stop",
    });
  const state = await call("/state");
  const subject = state.subjects.find((x: any) => x.name === "Chinese");
  const topic = state.topics.find(
    (x: any) => x.subject_id === subject.id && x.name === "Writing",
  );
  const prefix = "Focus-" + Date.now();
  const t = await call(
    "/tasks",
    "POST",
    {
      title: prefix + " paper",
      subject_id: subject.id,
      topic_id: topic.id,
      estimated: 90,
    },
    201,
  );

  await call("/tasks/" + t.id + "/action", "POST", { action: "start" });
  await db.query(
    "UPDATE intervals SET start_at=$2 WHERE session_id IN (SELECT id FROM sessions WHERE task_id=$1) AND end_at IS NULL",
    [t.id, new Date(Date.now() - 12 * 60000)],
  );
  await call("/tasks/" + t.id + "/action", "POST", {
    action: "pause",
    note: "做到 P.42 Q3",
  });
  let snap = await snapshot();
  const paused = snap.sessions.find((x: any) => x.task_id === t.id);
  assert.equal(paused.state, "PAUSED");
  assert.equal(paused.note, "做到 P.42 Q3");
  assert.equal(snap.checkpoints[t.id], "做到 P.42 Q3");
  const pausedActual = taskActual(
    {
      ...snap,
      sessions: (
        await db.query("SELECT * FROM sessions WHERE task_id=$1", [t.id])
      ).rows,
      intervals: (
        await db.query(
          "SELECT i.* FROM intervals i JOIN sessions s ON s.id=i.session_id WHERE s.task_id=$1",
          [t.id],
        )
      ).rows,
      totals: undefined,
    },
    t.id,
    Date.now(),
  );
  assert.ok(pausedActual >= 12 && pausedActual < 12.2);

  await call("/sessions/" + paused.id, "PATCH", { note: "卡住呢題下次再睇" });
  snap = await snapshot();
  assert.equal(snap.checkpoints[t.id], "卡住呢題下次再睇");

  await call("/tasks/" + t.id + "/action", "POST", { action: "resume" });
  await call("/tasks/" + t.id + "/action", "POST", {
    action: "stop",
    note: "做到 P.42 Q3",
  });
  const stopped = (
    await db.query("SELECT * FROM sessions WHERE task_id=$1", [t.id])
  ).rows[0];
  assert.equal(stopped.state, "STOPPED");
  assert.equal(stopped.note, "做到 P.42 Q3");
  const history = await call("/history/tasks?task=" + t.id);
  const stopEvent = history.items.find((e: any) => e.kind === "SESSION_STOPPED");
  assert.equal(stopEvent.session_note, "做到 P.42 Q3");
  const pauseEvent = history.items.find((e: any) => e.kind === "SESSION_PAUSED");
  assert.equal(pauseEvent.session_note, "做到 P.42 Q3");

  const beforeManual = Number(
    (await db.query("SELECT remaining FROM tasks WHERE id=$1", [t.id])).rows[0]
      .remaining,
  );
  const logged = await call(
    "/tasks/" + t.id + "/sessions",
    "POST",
    {
      duration: 25,
      date: isoDay(),
      start_time: "09:00",
      note: "紙本練習",
    },
    201,
  );
  assert.equal(logged.source, "MANUAL");
  assert.equal(logged.note, "紙本練習");
  assert.ok(Math.abs(logged.duration - 25) < 0.05);
  const afterManual = (
    await db.query("SELECT remaining,status FROM tasks WHERE id=$1", [t.id])
  ).rows[0];
  assert.equal(afterManual.status, "IN_PROGRESS");
  assert.ok(Math.abs(beforeManual - afterManual.remaining - 25) < 0.05);
  snap = await snapshot();
  assert.equal(snap.checkpoints[t.id], "做到 P.42 Q3");
  const todayWire = await snapshot();
  const todayActual = taskActual(
    todayWire,
    t.id,
    Date.parse(todayWire.now),
    isoDay(),
  );
  assert.ok(todayActual >= 25);

  const listed = await call("/tasks/" + t.id + "/sessions");
  assert.ok(
    listed.items.some((x: any) => x.id === logged.id && x.duration >= 24.9),
  );

  const recent = await call(
    "/tasks/" + t.id + "/sessions",
    "POST",
    { duration: 15, note: "剛補錄" },
    201,
  );
  const extended = await call("/sessions/" + recent.id, "PATCH", {
    duration: 18,
  });
  assert.ok(Math.abs(extended.duration - 18) < 0.05);
  assert.ok(new Date(extended.ended_at).getTime() <= Date.now() + 60000);
  await call("/sessions/" + recent.id, "DELETE");
  await call("/sessions/" + logged.id, "PATCH", {
    duration: 40,
    note: "紙本練習改 40 分鐘",
  });
  const afterEdit = (
    await db.query("SELECT remaining FROM tasks WHERE id=$1", [t.id])
  ).rows[0];
  assert.ok(Math.abs(afterManual.remaining - afterEdit.remaining - 15) < 0.05);
  const review = (
    await db.query("SELECT * FROM reviews WHERE session_id=$1", [logged.id])
  ).rows[0];
  assert.ok(review);
  assert.ok(Math.abs(review.duration - 40) < 0.05);

  const exam = await call(
    "/exams",
    "POST",
    { title: prefix + " exam", subject_id: subject.id },
    201,
  );
  await call("/exams/" + exam.id + "/tasks", "POST", { task_id: t.id }, 201);
  let detail = await call("/exams/" + exam.id);
  assert.ok(detail.exam.logged >= 50);
  const coverage = detail.coverage.find((x: any) => x.subject_id === subject.id);
  assert.ok(coverage.last_at);

  await call("/sessions/" + logged.id, "DELETE");
  const afterDelete = (
    await db.query("SELECT remaining FROM tasks WHERE id=$1", [t.id])
  ).rows[0];
  assert.ok(Math.abs(afterDelete.remaining - beforeManual) < 0.05);
  assert.equal(
    (await db.query("SELECT 1 FROM sessions WHERE id=$1", [logged.id])).rowCount,
    0,
  );
  assert.equal(
    (await db.query("SELECT 1 FROM reviews WHERE session_id=$1", [logged.id]))
      .rowCount,
    0,
  );
  detail = await call("/exams/" + exam.id);
  assert.ok(detail.exam.logged < 50);

  await call("/tasks/" + t.id + "/sessions", "POST", { duration: 0 }, 400);
  await call("/tasks/" + t.id + "/sessions", "POST", { duration: 2000 }, 400);
  await call(
    "/tasks/" + t.id + "/sessions",
    "POST",
    { duration: 10, date: isoDay() },
    400,
  );
  await call(
    "/tasks/" + t.id + "/sessions",
    "POST",
    { started_at: "2099-01-01T10:00:00+08:00", duration: 10 },
    400,
  );
  await call(
    "/tasks/" + t.id + "/action",
    "POST",
    {
      action: "pause",
      note: "x".repeat(201),
    },
    400,
  );
  await call("/sessions/" + stopped.id, "PATCH", {}, 400);
  await call("/sessions/not-a-uuid", "PATCH", { note: "x" }, 400);

  await call("/tasks/" + t.id + "/action", "POST", { action: "start" });
  const live = (
    await db.query(
      "SELECT id FROM sessions WHERE task_id=$1 AND state IN ('RUNNING','PAUSED')",
      [t.id],
    )
  ).rows[0];
  await call("/sessions/" + live.id, "PATCH", { duration: 15 }, 400);
  await call("/sessions/" + live.id, "DELETE", undefined, 400);
  await call("/sessions/" + live.id, "PATCH", { note: "專注中記下" });
  await call("/tasks/" + t.id + "/action", "POST", { action: "stop" });

  const cancelled = await call(
    "/tasks",
    "POST",
    { title: prefix + " cancelled", subject_id: subject.id },
    201,
  );
  await call("/tasks/" + cancelled.id + "/action", "POST", { action: "cancel" });
  await call(
    "/tasks/" + cancelled.id + "/sessions",
    "POST",
    { duration: 10 },
    400,
  );

  const completed = await call(
    "/tasks",
    "POST",
    {
      title: prefix + " done",
      subject_id: subject.id,
      estimated: 30,
    },
    201,
  );
  await call("/tasks/" + completed.id + "/action", "POST", {
    action: "complete",
  });
  const late = await call(
    "/tasks/" + completed.id + "/sessions",
    "POST",
    { duration: 18, note: "完成後補回紙本" },
    201,
  );
  assert.equal(
    (await db.query("SELECT remaining FROM tasks WHERE id=$1", [completed.id]))
      .rows[0].remaining,
    0,
  );
  const doneWire = await snapshot();
  assert.ok(taskActual(doneWire, completed.id, Date.parse(doneWire.now)) >= 18);
  await call("/sessions/" + late.id, "DELETE");

  for (const path of [
    "/tasks/" + t.id + "/sessions",
    "/sessions/" + stopped.id,
  ]) {
    assert.equal((await fetch(base + "/api" + path)).status, 401);
  }
  assert.equal(
    (
      await fetch(base + "/api/tasks/" + t.id + "/sessions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ duration: 10 }),
      })
    ).status,
    401,
  );
  const cross = await fetch(base + "/api/tasks/" + t.id + "/sessions", {
    method: "POST",
    headers: {
      Origin: "https://attacker.invalid",
      "Content-Type": "application/json",
      Cookie: cookie,
    },
    body: JSON.stringify({ duration: 10 }),
  });
  assert.equal(cross.status, 403);
  const crossPatch = await fetch(base + "/api/sessions/" + stopped.id, {
    method: "PATCH",
    headers: {
      Origin: "https://attacker.invalid",
      "Content-Type": "application/json",
      Cookie: cookie,
    },
    body: JSON.stringify({ note: "nope" }),
  });
  assert.equal(crossPatch.status, 403);

  await call("/tasks/" + t.id + "/action", "POST", { action: "complete" });
  await call("/exams/" + exam.id, "DELETE");
});

test("JSON backup export and restore round-trip keeps login and study data", async () => {
  await login();
  const prefix = "backup-" + Date.now();
  const subject = await call(
    "/subjects",
    "POST",
    { name: prefix + " 科目", color: "teal" },
    201,
  );
  const topic = await call(
    "/topics",
    "POST",
    { subject_id: subject.id, name: prefix + " 課題" },
    201,
  );
  const task = await call(
    "/tasks",
    "POST",
    {
      title: prefix + " 任務",
      subject_id: subject.id,
      topic_id: topic.id,
      estimated: 40,
      note: "備份備註",
      subtasks: ["甲"],
    },
    201,
  );
  const exam = await call(
    "/exams",
    "POST",
    { title: prefix + " 考試", subject_id: subject.id },
    201,
  );
  await call(`/exams/${exam.id}/tasks`, "POST", { task_id: task.id }, 201);
  const session = await call(
    `/tasks/${task.id}/sessions`,
    "POST",
    { duration: 18, note: "做到 P.12" },
    201,
  );
  await call("/reviews", "POST", {
    subject_id: subject.id,
    topic_id: topic.id,
    reviewed_at: new Date().toISOString(),
    duration: 12,
    note: "手動複習",
  }, 201);
  const hashBefore = (
    await db.query("SELECT password_hash, locale, routine FROM settings WHERE id=1")
  ).rows[0];
  const sessionsBefore = Number(
    (await db.query("SELECT COUNT(*) FROM auth_sessions")).rows[0].count,
  );
  const exported = await fetch(base + "/api/backup/export", {
    headers: { Cookie: cookie },
  });
  assert.equal(exported.status, 200);
  assert.match(
    exported.headers.get("content-disposition") || "",
    /liubai-backup-\d{4}-\d{2}-\d{2}\.json/,
  );
  const snapshot = await exported.json();
  const raw = JSON.stringify(snapshot);
  assert.equal(snapshot.version, 1);
  assert.ok(snapshot.exported_at);
  assert.ok(snapshot.subjects.some((row: any) => row.id === subject.id));
  assert.ok(snapshot.topics.some((row: any) => row.id === topic.id));
  assert.ok(snapshot.exams.some((row: any) => row.id === exam.id));
  assert.ok(snapshot.exam_tasks.some((row: any) => row.task_id === task.id));
  assert.ok(snapshot.exam_topics.some((row: any) => row.task_id === task.id));
  assert.ok(snapshot.tasks.some((row: any) => row.id === task.id));
  assert.ok(snapshot.subtasks.some((row: any) => row.task_id === task.id));
  assert.ok(snapshot.sessions.some((row: any) => row.id === session.id));
  assert.ok(snapshot.reviews.some((row: any) => row.note === "手動複習"));
  assert.ok(snapshot.settings.routine);
  assert.ok(!raw.includes("password_hash"));
  assert.ok(!raw.includes("auth_sessions"));
  assert.ok(!raw.includes("claim_token"));
  assert.ok(!raw.includes("token_hash"));
  if (hashBefore.password_hash)
    assert.ok(!raw.includes(hashBefore.password_hash));

  await call("/subjects/" + subject.id, "PATCH", { name: prefix + " 已改名" });
  await call(
    "/tasks",
    "POST",
    { title: prefix + " 應被還原移除", estimated: 10 },
    201,
  );
  await call("/locale", "PUT", { locale: "en" });
  const restored = await call("/backup/restore", "POST", snapshot);
  assert.equal(restored.ok, true);
  const after = await call("/state");
  assert.equal(after.locale, hashBefore.locale === "en" ? "en" : "zh-Hant");
  assert.equal(
    (await db.query("SELECT name FROM subjects WHERE id=$1", [subject.id])).rows[0]
      .name,
    prefix + " 科目",
  );
  assert.equal(
    (await db.query("SELECT note FROM sessions WHERE id=$1", [session.id])).rows[0]
      .note,
    "做到 P.12",
  );
  assert.equal(
    (
      await db.query("SELECT COUNT(*) FROM tasks WHERE title=$1", [
        prefix + " 應被還原移除",
      ])
    ).rows[0].count,
    "0",
  );
  assert.equal(
    (
      await db.query(
        "SELECT COUNT(*) FROM exam_tasks WHERE exam_id=$1 AND task_id=$2",
        [exam.id, task.id],
      )
    ).rows[0].count,
    "1",
  );
  assert.equal(
    (await db.query("SELECT password_hash FROM settings WHERE id=1")).rows[0]
      .password_hash,
    hashBefore.password_hash,
  );
  assert.equal(
    Number((await db.query("SELECT COUNT(*) FROM auth_sessions")).rows[0].count),
    sessionsBefore,
  );
  assert.equal((await call("/auth/session")).ok, true);
  assert.deepEqual(
    (await db.query("SELECT routine FROM settings WHERE id=1")).rows[0].routine,
    hashBefore.routine,
  );
});

test("malformed backup restore is rejected without partial writes", async () => {
  await login();
  const prefix = "restore-guard-" + Date.now();
  const marker = await call(
    "/tasks",
    "POST",
    { title: prefix, estimated: 15 },
    201,
  );
  const exported = await (
    await fetch(base + "/api/backup/export", { headers: { Cookie: cookie } })
  ).json();
  const markerCount = async () =>
    Number(
      (
        await db.query("SELECT COUNT(*) FROM tasks WHERE id=$1", [marker.id])
      ).rows[0].count,
    );
  assert.equal(await markerCount(), 1);

  const unsupported = await call(
    "/backup/restore",
    "POST",
    { ...exported, version: 2 },
    400,
  );
  assert.match(unsupported.error, /版本不受支援/);
  assert.equal(await markerCount(), 1);

  const missing = await call(
    "/backup/restore",
    "POST",
    { version: 1, exported_at: exported.exported_at },
    400,
  );
  assert.match(missing.error, /不完整或格式不正確/);
  assert.equal(await markerCount(), 1);

  const brokenFk = structuredClone(exported);
  brokenFk.topics = [
    ...(brokenFk.topics || []),
    {
      id: "11111111-1111-4111-8111-111111111111",
      subject_id: "22222222-2222-4222-8222-222222222222",
      name: "斷開的課題",
    },
  ];
  const fk = await call("/backup/restore", "POST", brokenFk, 400);
  assert.match(fk.error, /找不到對應科目/);
  assert.equal(await markerCount(), 1);

  const brokenInterval = structuredClone(exported);
  assert.ok(brokenInterval.intervals.length);
  brokenInterval.intervals[0].end_at = "2000-01-01T00:00:00.000Z";
  brokenInterval.intervals[0].start_at = "2000-01-01T01:00:00.000Z";
  const rolled = await call("/backup/restore", "POST", brokenInterval, 400);
  assert.match(rolled.error, /原有資料保持不變/);
  assert.equal(await markerCount(), 1);
  assert.equal(
    (await db.query("SELECT title FROM tasks WHERE id=$1", [marker.id])).rows[0]
      .title,
    prefix,
  );

  const invalidJson = await fetch(base + "/api/backup/restore", {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: "{",
  });
  assert.equal(invalidJson.status, 400);
  assert.match((await invalidJson.json()).error, /不是有效的 JSON/);
  assert.equal(await markerCount(), 1);

  assert.equal(
    (await fetch(base + "/api/backup/export")).status,
    401,
  );
  const cross = await fetch(base + "/api/backup/restore", {
    method: "POST",
    headers: {
      Origin: "https://attacker.invalid",
      "Content-Type": "application/json",
      Cookie: cookie,
    },
    body: JSON.stringify(exported),
  });
  assert.equal(cross.status, 403);
  assert.equal(await markerCount(), 1);
});

test("weekly summary and CSV history export stay factual and escaped", async () => {
  await login();
  const prefix = "week-" + Date.now();
  const subject = await call(
    "/subjects",
    "POST",
    { name: prefix, color: "blue" },
    201,
  );
  const topic = await call(
    "/topics",
    "POST",
    { subject_id: subject.id, name: prefix + " 課題" },
    201,
  );
  const task = await call(
    "/tasks",
    "POST",
    {
      title: "=1+1, " + prefix,
      subject_id: subject.id,
      topic_id: topic.id,
      estimated: 30,
    },
    201,
  );
  await call(
    `/tasks/${task.id}/sessions`,
    "POST",
    { duration: 25, note: "+續讀備註" },
    201,
  );
  await call(`/tasks/${task.id}/action`, "POST", { action: "complete" });
  const weeks = await call("/history/weeks");
  assert.equal(weeks.weeks.length, 4);
  assert.equal(weeks.weeks[0].current, true);
  assert.ok(weeks.weeks[0].minutes >= 25);
  assert.ok(weeks.weeks[0].completed >= 1);
  const currentSubject = weeks.weeks[0].subjects.find(
    (row: any) => row.id === subject.id,
  );
  assert.ok(currentSubject);
  assert.equal(currentSubject.name, prefix);
  assert.ok(currentSubject.minutes >= 25);

  await call("/subjects/" + subject.id, "PATCH", { name: prefix + " 新名" });
  const renamed = await call("/history/weeks");
  assert.equal(
    renamed.weeks[0].subjects.find((row: any) => row.id === subject.id).name,
    prefix + " 新名",
  );

  const previous = addDays(weekStart(isoDay()), -7);
  const earlier = await call(
    "/tasks",
    "POST",
    {
      title: prefix + " 上週",
      subject_id: subject.id,
      estimated: 40,
    },
    201,
  );
  await call(
    `/tasks/${earlier.id}/sessions`,
    "POST",
    { date: previous, start_time: "18:00", duration: 40 },
    201,
  );
  const withPrevious = await call("/history/weeks");
  const previousWeek = withPrevious.weeks[1].subjects.find(
    (row: any) => row.id === subject.id,
  );
  assert.ok(previousWeek);
  assert.ok(previousWeek.minutes >= 40);

  const csvResponse = await fetch(base + "/api/history/export.csv", {
    headers: { Cookie: cookie },
  });
  assert.equal(csvResponse.status, 200);
  assert.match(csvResponse.headers.get("content-type") || "", /text\/csv/);
  const csvBytes = new Uint8Array(await csvResponse.arrayBuffer());
  assert.deepEqual([...csvBytes.slice(0, 3)], [0xef, 0xbb, 0xbf]);
  const csv = new TextDecoder().decode(csvBytes);
  assert.match(csv, /日期,科目,課題,任務,實際分鐘,續讀備註/);
  assert.match(csv, /'=1\+1/);
  assert.match(csv, /'\+續讀備註/);
  assert.match(csv, new RegExp(prefix + " 新名"));
  assert.equal(
    (await fetch(base + "/api/history/weeks")).status,
    401,
  );
  const cross = await fetch(base + "/api/history/export.csv", {
    headers: { Origin: "https://attacker.invalid", Cookie: cookie },
  });
  assert.equal(cross.status, 403);
});

test("007-focus-sessions migration is idempotent and preserves notes", async () => {
  const sql = await readFile("server/migrations/007-focus-sessions.sql", "utf8");
  const before = (
    await db.query("SELECT id, note, source FROM sessions ORDER BY id LIMIT 20")
  ).rows;
  await db.query(sql);
  await db.query(sql);
  const after = (
    await db.query("SELECT id, note, source FROM sessions ORDER BY id LIMIT 20")
  ).rows;
  assert.deepEqual(after, before);
  const cols = (
    await db.query(
      "SELECT column_name FROM information_schema.columns WHERE table_name='sessions' AND column_name IN ('note','source') ORDER BY column_name",
    )
  ).rows.map((r: { column_name: string }) => r.column_name);
  assert.deepEqual(cols, ["note", "source"]);
});

