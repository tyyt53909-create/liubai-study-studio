import assert from "node:assert/strict";
import { test } from "node:test";
import type { Snapshot, Task } from "../shared/domain.ts";
import {
  addDays,
  capacity,
  finishEstimate,
  isOverdue,
  isoDay,
  latestReviews,
  overdueTasks,
  staleFirst,
  taskActual,
  taskRemaining,
  weekStart,
} from "../shared/domain.ts";
import {
  csvCell,
  historyCsv,
  previewBackup,
  recentWeeks,
  summarizeWeeks,
  toCsv,
} from "../shared/ownership.ts";
const day = "2026-09-07",
  now = Date.parse(day + "T18:00:00+08:00");
const task = (id: string, estimated: number): Task => ({
  id,
  title: id,
  subject_id: "chinese",
  topic_id: null,
  estimated,
  remaining: estimated,
  status: "TODO",
  note: "",
  is_review: true,
  bucket: "FLEXIBLE",
  routine_date: null,
  created_at: new Date(now).toISOString(),
  updated_at: null,
  completed_at: null,
  cancelled_at: null,
  priority_date: null,
});
function base(): Snapshot {
  return {
    subjects: [],
    topics: [],
    tasks: [],
    plans: [],
    sessions: [],
    intervals: [],
    subtasks: [],
    reviews: [],
    reminders: [],
    routine: {
      days: Array.from({ length: 7 }, () => ({
        english: 120,
        flexible: 120,
        start: "18:00",
      })),
    },
    locale: "zh-Hant",
    now: new Date(now).toISOString(),
    pushKey: null,
  };
}
function add(s: Snapshot, t: Task) {
  s.tasks.push(t);
  s.plans.push({ task_id: t.id, level: "DAY", on_date: day, fixed_time: null });
}
test("C: 120 capacity: 40+60 -> 100/20, +30 ->130/10", () => {
  const s = base();
  add(s, task("A", 40));
  add(s, task("B", 60));
  assert.equal(capacity(s, day, "FLEXIBLE", now).used, 100);
  assert.equal(capacity(s, day, "FLEXIBLE", now).remaining, 20);
  add(s, task("C", 30));
  assert.equal(capacity(s, day, "FLEXIBLE", now).over, 10);
});
test("F: completed 40 estimate / 27 actual saves 13 and restores capacity", () => {
  const s = base(),
    t = task("A", 40);
  t.status = "COMPLETED";
  t.remaining = 0;
  add(s, t);
  s.sessions.push({
    id: "s",
    task_id: "A",
    state: "COMPLETED",
    started_at: new Date(now - 27 * 60000).toISOString(),
    ended_at: new Date(now).toISOString(),
  });
  s.intervals.push({
    id: "i",
    session_id: "s",
    start_at: new Date(now - 27 * 60000).toISOString(),
    end_at: new Date(now).toISOString(),
  });
  assert.equal(t.estimated! - taskActual(s, t.id, now), 13);
  assert.equal(capacity(s, day, "FLEXIBLE", now).remaining, 93);
  s.intervals[0].start_at = new Date(now - 53 * 60000).toISOString();
  assert.equal(taskActual(s, t.id, now) - t.estimated!, 13);
  assert.equal(capacity(s, day, "FLEXIBLE", now).remaining, 67);
});
test("E: live interval deducted once, prior days actual excluded and pause gap excluded", () => {
  const s = base(),
    t = task("A", 60);
  t.remaining = 40;
  t.status = "IN_PROGRESS";
  add(s, t);
  s.sessions.push({
    id: "s",
    task_id: "A",
    state: "RUNNING",
    started_at: "2026-09-06T23:50:00+08:00",
    ended_at: null,
  });
  s.intervals.push(
    {
      id: "a",
      session_id: "s",
      start_at: "2026-09-06T23:50:00+08:00",
      end_at: "2026-09-07T00:10:00+08:00",
    },
    {
      id: "b",
      session_id: "s",
      start_at: "2026-09-07T17:45:00+08:00",
      end_at: null,
    },
  );
  assert.equal(taskActual(s, "A", now), 35);
  assert.equal(taskActual(s, "A", now, day), 25);
  assert.equal(taskRemaining(s, t, now), 25);
  assert.equal(capacity(s, day, "FLEXIBLE", now).used, 50);
});
test("H: routine independent of task, not double counted; flexible unaffected", () => {
  const s = base();
  assert.equal(capacity(s, day, "ENGLISH", now).used, 120);
  const t = {
    ...task("eng", 120),
    bucket: "ENGLISH" as const,
    routine_date: day,
  };
  add(s, t);
  assert.equal(capacity(s, day, "ENGLISH", now).used, 120);
  assert.equal(capacity(s, day, "FLEXIBLE", now).used, 0);
});
test("B: Hong Kong midnight/week boundaries use local date", () => {
  assert.equal(isoDay("2026-09-06T16:05:00Z"), day);
  assert.equal(weekStart("2026-09-06"), "2026-08-31");
  assert.equal(weekStart("2026-09-07"), day);
});
test("G: subject latest is Sep5 while Writing remains Sep1", () => {
  const s = base();
  s.reviews = [
    {
      id: "1",
      subject_id: "Chinese",
      topic_id: "Writing",
      session_id: null,
      reviewed_at: "2026-09-01T10:00:00Z",
      duration: 30,
      source: "MANUAL",
      note: "",
    },
    {
      id: "2",
      subject_id: "Chinese",
      topic_id: "Classical Chinese",
      session_id: null,
      reviewed_at: "2026-09-05T10:00:00Z",
      duration: 30,
      source: "MANUAL",
      note: "",
    },
  ];
  assert.equal(latestReviews(s.reviews, "Chinese")?.id, "2");
  assert.equal(latestReviews(s.reviews, "Chinese", "Writing")?.id, "1");
  assert.equal(
    latestReviews(s.reviews, "Chinese", "Classical Chinese")?.id,
    "2",
  );
});
test("least-recently-reviewed order puts never-studied topics first", () => {
  const rows = [
    {
      last_at: "2026-09-05T10:00:00.000Z",
      subject_name: "Chinese",
      topic_name: "Writing",
    },
    { last_at: null, subject_name: "Biology", topic_name: "Cells" },
    {
      last_at: "2026-09-01T10:00:00.000Z",
      subject_name: "Chinese",
      topic_name: "Classical Chinese",
    },
  ];
  assert.deepEqual(
    [...rows].sort(staleFirst).map((r) => r.topic_name),
    ["Cells", "Classical Chinese", "Writing"],
  );
});
test("finish estimate anchors to start/now, respects fixed time and detects conflicts", () => {
  const s = base();
  s.routine.days.forEach((d) => (d.english = 0));
  add(s, task("a", 40));
  assert.equal(
    finishEstimate(s, day, now).at,
    new Date(now + 40 * 60000).toISOString(),
  );
  add(s, task("fixed", 30));
  s.plans[1] = {
    task_id: "fixed",
    level: "FIXED",
    on_date: day,
    fixed_time: "19:00",
  };
  assert.equal(finishEstimate(s, day, now).at, "2026-09-07T11:30:00.000Z");
  s.plans[1].fixed_time = "17:00";
  assert.deepEqual(finishEstimate(s, day, now).collisions, ["fixed"]);
});

test("fixed English reserves only the unallocated remainder for custom tasks", () => {
  const s = base();
  add(s, { ...task("custom", 40), bucket: "ENGLISH" });
  assert.equal(capacity(s, day, "ENGLISH", now).implicit, 80);
  add(s, { ...task("routine", 80), bucket: "ENGLISH", routine_date: day });
  assert.equal(capacity(s, day, "ENGLISH", now).used, 120);
  assert.equal(capacity(s, day, "ENGLISH", now).implicit, 0);
});
test("overdue DAY/FIXED tasks stay visible without entering today's capacity", () => {
  const s = base();
  add(s, task("today", 30));
  const plan = (id: string, level: "DAY" | "FIXED" | "WEEK", on_date: string, fixed_time: string | null = null) => {
    s.tasks.push(task(id, 40));
    s.plans.push({ task_id: id, level, on_date, fixed_time });
  };
  plan("fixed-yesterday", "FIXED", addDays(day, -1), "08:00");
  plan("day-yesterday", "DAY", addDays(day, -1));
  plan("day-older", "DAY", addDays(day, -5));
  plan("last-week", "WEEK", weekStart(addDays(day, -7)));
  plan("tomorrow", "DAY", addDays(day, 1));
  plan("done", "DAY", addDays(day, -2));
  s.tasks.find((t) => t.id === "done")!.status = "COMPLETED";
  plan("cancelled", "FIXED", addDays(day, -2), "09:00");
  s.tasks.find((t) => t.id === "cancelled")!.status = "CANCELLED";
  plan("started", "DAY", addDays(day, -3));
  s.tasks.find((t) => t.id === "started")!.status = "IN_PROGRESS";
  assert.deepEqual(
    overdueTasks(s, day).map((t) => t.id),
    ["day-older", "started", "day-yesterday", "fixed-yesterday"],
  );
  const p = (id: string) => s.plans.find((x) => x.task_id === id)!;
  const t = (id: string) => s.tasks.find((x) => x.id === id)!;
  assert.equal(isOverdue(p("today"), t("today"), day), false);
  assert.equal(isOverdue(p("fixed-yesterday"), t("fixed-yesterday"), day), true);
  const cap = capacity(s, day, "FLEXIBLE", now);
  assert.deepEqual(cap.planned.map((x) => x.id), ["today"]);
  assert.equal(cap.used, 30);
  assert.equal(cap.remaining, 90);
  assert.deepEqual(finishEstimate(s, day, now).collisions, []);
});

test("weekly summary uses Monday–Sunday Hong Kong weeks and current subject names", () => {
  assert.deepEqual(recentWeeks("2026-12-21", 2), [
    { start: "2026-12-21", end: "2026-12-27" },
    { start: "2026-12-14", end: "2026-12-20" },
  ]);
  const weeks = summarizeWeeks({
    day: "2026-12-21",
    now: Date.parse("2026-12-21T12:20:00+08:00"),
    weeks: 4,
    subjects: [
      { id: "eng", name: "英文" },
      { id: "chi", name: "中文" },
    ],
    tasks: [
      { id: "t1", subject_id: "eng", completed_at: "2026-12-21T10:00:00+08:00" },
      { id: "t2", subject_id: "chi", completed_at: "2026-12-20T10:00:00+08:00" },
      { id: "t3", subject_id: null, completed_at: null },
      { id: "t4", subject_id: "gone", completed_at: null },
    ],
    sessions: [
      { id: "s1", task_id: "t1" },
      { id: "s2", task_id: "t2" },
      { id: "s3", task_id: "t3" },
      { id: "s4", task_id: "t4" },
    ],
    intervals: [
      {
        session_id: "s1",
        start_at: "2026-12-20T23:30:00+08:00",
        end_at: "2026-12-21T00:30:00+08:00",
      },
      {
        session_id: "s2",
        start_at: "2026-12-20T18:00:00+08:00",
        end_at: "2026-12-20T18:40:00+08:00",
      },
      {
        session_id: "s3",
        start_at: "2026-12-21T12:00:00+08:00",
        end_at: null,
      },
      {
        session_id: "s4",
        start_at: "2026-11-20T18:00:00+08:00",
        end_at: "2026-11-20T19:00:00+08:00",
      },
    ],
  });
  assert.equal(weeks.length, 4);
  assert.equal(weeks[0].current, true);
  assert.equal(weeks[0].minutes, 50);
  assert.equal(weeks[0].completed, 1);
  assert.deepEqual(weeks[0].subjects, [
    { id: "eng", name: "英文", minutes: 30 },
    { id: null, name: "未分類", minutes: 20 },
  ]);
  assert.equal(weeks[1].minutes, 70);
  assert.equal(weeks[1].completed, 1);
  assert.deepEqual(
    weeks[1].subjects.map((row) => [row.name, row.minutes]),
    [
      ["中文", 40],
      ["英文", 30],
    ],
  );
  assert.equal(weeks[2].minutes, 0);
  assert.equal(weeks[3].minutes, 0);
});

test("CSV export keeps Traditional Chinese and escapes formula cells", () => {
  assert.equal(csvCell("中文"), "中文");
  assert.equal(csvCell("=1+1"), "'=1+1");
  assert.equal(csvCell("+cmd"), "'+cmd");
  assert.equal(csvCell("-2+3"), "'-2+3");
  assert.equal(csvCell("@SUM(A1)"), "'@SUM(A1)");
  assert.equal(csvCell("  =HYPERLINK(\"x\")"), "\"'  =HYPERLINK(\"\"x\"\")\"");
  assert.equal(csvCell('做到 P.42, "Q3"'), '"做到 P.42, ""Q3"""');
  const csv = historyCsv([
    {
      date: "2026-12-21",
      subject: "中文",
      topic: "寫作",
      title: "=1+1",
      minutes: 25,
      note: "+續讀",
    },
  ]);
  assert.equal(csv.charCodeAt(0), 0xfeff);
  assert.match(csv, /日期,科目,課題,任務,實際分鐘,續讀備註/);
  assert.match(csv, /'=1\+1/);
  assert.match(csv, /'\+續讀/);
  assert.match(csv, /中文/);
  assert.equal(toCsv([["a,b"]]), '\uFEFF"a,b"\r\n');
});

test("backup preview reads export date and study counts", () => {
  const preview = previewBackup({
    version: 1,
    exported_at: "2026-12-21T06:30:00.000Z",
    subjects: [{}, {}],
    exams: [{}],
    tasks: [{}, {}, {}],
    sessions: [{}],
    reviews: [{}, {}],
  });
  assert.deepEqual(preview, {
    version: 1,
    exported_at: "2026-12-21T06:30:00.000Z",
    subjects: 2,
    exams: 1,
    tasks: 3,
    sessions: 1,
    reviews: 2,
  });
  assert.throws(() => previewBackup({ version: 2, exported_at: "2026-12-21T06:30:00.000Z" }));
});
