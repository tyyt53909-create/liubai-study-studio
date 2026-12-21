import assert from "node:assert/strict";
import { test } from "node:test";
import {
  clockToMinutes,
  defaultEnd,
  formatRange,
  hkWeekday,
  layoutDayBlocks,
  minutesToClock,
  monthGrid,
  rangesOverlap,
  resizeEnd,
  scheduledMinutes,
  shiftRange,
  snapMinute,
  taskDurationMinutes,
  uniqueWeekdays,
  visibleWindow,
  weekDays,
} from "../shared/schedule.ts";

test("clock helpers stay on Hong Kong minutes and allow midnight end", () => {
  assert.equal(minutesToClock(0), "00:00");
  assert.equal(minutesToClock(20 * 60), "20:00");
  assert.equal(minutesToClock(1440), "24:00");
  assert.equal(clockToMinutes("20:00"), 1200);
  assert.equal(clockToMinutes("24:00"), 1440);
  assert.equal(clockToMinutes("25:00"), null);
  assert.equal(formatRange(1200, 1245), "20:00–20:45");
  assert.equal(defaultEnd(20 * 60), 20 * 60 + 45);
  assert.equal(defaultEnd(23 * 60 + 30), 1440);
});

test("weekday, week, and month grids start on Monday in Hong Kong", () => {
  assert.equal(hkWeekday("2026-12-21"), 1);
  assert.equal(hkWeekday("2026-12-27"), 7);
  assert.deepEqual(weekDays("2026-12-23"), [
    "2026-12-21",
    "2026-12-22",
    "2026-12-23",
    "2026-12-24",
    "2026-12-25",
    "2026-12-26",
    "2026-12-27",
  ]);
  const grid = monthGrid("2026-12-21");
  assert.equal(grid.length, 42);
  assert.equal(grid[0], "2026-11-30");
  assert.equal(hkWeekday(grid[0]), 1);
});

test("overlap layout places concurrent blocks side by side", () => {
  const laid = layoutDayBlocks([
    { id: "a", start_minute: 600, end_minute: 660 },
    { id: "b", start_minute: 630, end_minute: 690 },
    { id: "c", start_minute: 720, end_minute: 780 },
  ]);
  const a = laid.find((row) => row.id === "a")!;
  const b = laid.find((row) => row.id === "b")!;
  const c = laid.find((row) => row.id === "c")!;
  assert.equal(a.cols, 2);
  assert.equal(b.cols, 2);
  assert.notEqual(a.col, b.col);
  assert.equal(c.cols, 1);
  assert.equal(c.col, 0);
  assert.equal(rangesOverlap(a, b), true);
  assert.equal(rangesOverlap(a, c), false);
});

test("shift, resize, snap, and duration helpers stay inside the day", () => {
  assert.deepEqual(shiftRange(60, 120, -90), {
    start_minute: 0,
    end_minute: 60,
  });
  assert.deepEqual(shiftRange(1380, 1440, 30), {
    start_minute: 1380,
    end_minute: 1440,
  });
  assert.deepEqual(resizeEnd(1200, 1245, 15), {
    start_minute: 1200,
    end_minute: 1260,
  });
  assert.deepEqual(resizeEnd(1200, 1210, -30), {
    start_minute: 1200,
    end_minute: 1201,
  });
  assert.equal(snapMinute(20 * 60 + 7), 20 * 60);
  assert.equal(taskDurationMinutes(null), 45);
  assert.equal(taskDurationMinutes(30), 30);
  assert.deepEqual(uniqueWeekdays([3, 1, 1, 9, 7]), [1, 3, 7]);
  assert.equal(scheduledMinutes([{ start_minute: 60, end_minute: 120 }]), 60);
});

test("day window defaults to the study hours and expands for early blocks", () => {
  assert.deepEqual(visibleWindow([], false), { start: 420, end: 1440 });
  assert.deepEqual(
    visibleWindow([{ start_minute: 360, end_minute: 400 }], false),
    { start: 0, end: 1440 },
  );
  assert.deepEqual(visibleWindow([], true), { start: 0, end: 1440 });
});
