import { addDays, weekStart } from "./domain.ts";

export const SCHEDULE_KINDS = ["STUDY", "FIXED", "BREAK", "OTHER"] as const;
export type ScheduleKind = (typeof SCHEDULE_KINDS)[number];
export const SCHEDULE_KIND_LABEL: Record<ScheduleKind, string> = {
  STUDY: "學習",
  FIXED: "固定事項",
  BREAK: "休息",
  OTHER: "其他",
};
export const DEFAULT_BLOCK_MINUTES = 45;
export const STUDY_WINDOW_START = 7 * 60;
export const STUDY_WINDOW_END = 24 * 60;

export interface ScheduleBlock {
  id: string;
  on_date: string;
  start_minute: number;
  end_minute: number;
  title: string;
  kind: ScheduleKind;
  task_id: string | null;
  subject_id: string | null;
  notes: string | null;
  template_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface ScheduleTemplate {
  id: string;
  title: string;
  weekdays: number[];
  start_minute: number;
  end_minute: number;
  kind: ScheduleKind;
  subject_id: string | null;
  notes: string | null;
  active: boolean;
  created_at: string;
  updated_at: string;
}

export function minutesToClock(minute: number) {
  const clamped = Math.max(0, Math.min(1440, Math.round(minute)));
  if (clamped === 1440) return "24:00";
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

export function clockToMinutes(clock: string) {
  if (clock === "24:00") return 1440;
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(clock);
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

export function formatRange(start: number, end: number) {
  return `${minutesToClock(start)}–${minutesToClock(end)}`;
}

export function hkWeekday(day: string) {
  const n = new Date(`${day}T12:00:00+08:00`).getUTCDay();
  return n === 0 ? 7 : n;
}

export function hkMinutesNow(now: number) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Hong_Kong",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(new Date(now));
  const hour = Number(parts.find((p) => p.type === "hour")?.value ?? 0);
  const minute = Number(parts.find((p) => p.type === "minute")?.value ?? 0);
  return hour * 60 + minute;
}

export function snapMinute(minute: number, step = 15) {
  return Math.max(0, Math.min(1440, Math.round(minute / step) * step));
}

export function defaultEnd(start: number, duration = DEFAULT_BLOCK_MINUTES) {
  return Math.min(1440, Math.max(start + 1, start + duration));
}

export function clampRange(start: number, end: number) {
  const s = Math.max(0, Math.min(1439, Math.round(start)));
  const e = Math.max(s + 1, Math.min(1440, Math.round(end)));
  return { start_minute: s, end_minute: e };
}

export function shiftRange(
  start: number,
  end: number,
  delta: number,
) {
  const duration = end - start;
  let nextStart = start + delta;
  let nextEnd = end + delta;
  if (nextStart < 0) {
    nextStart = 0;
    nextEnd = duration;
  }
  if (nextEnd > 1440) {
    nextEnd = 1440;
    nextStart = Math.max(0, 1440 - duration);
  }
  return clampRange(nextStart, nextEnd);
}

export function resizeEnd(start: number, end: number, delta: number) {
  return clampRange(start, end + delta);
}

export function rangesOverlap(
  a: { start_minute: number; end_minute: number },
  b: { start_minute: number; end_minute: number },
) {
  return a.start_minute < b.end_minute && b.start_minute < a.end_minute;
}

export type LaidOutBlock<T> = T & { col: number; cols: number };

export function layoutDayBlocks<T extends { id: string; start_minute: number; end_minute: number }>(
  blocks: T[],
): LaidOutBlock<T>[] {
  const sorted = [...blocks].sort(
    (a, b) =>
      a.start_minute - b.start_minute ||
      b.end_minute - a.end_minute ||
      a.id.localeCompare(b.id),
  );
  const result: LaidOutBlock<T>[] = [];
  let cluster: T[] = [];
  let clusterEnd = -1;

  const flush = () => {
    if (!cluster.length) return;
    const colEnds: number[] = [];
    const placed: { item: T; col: number }[] = [];
    for (const item of cluster) {
      let col = colEnds.findIndex((end) => end <= item.start_minute);
      if (col === -1) {
        col = colEnds.length;
        colEnds.push(item.end_minute);
      } else colEnds[col] = item.end_minute;
      placed.push({ item, col });
    }
    const cols = Math.max(1, colEnds.length);
    for (const row of placed) result.push({ ...row.item, col: row.col, cols });
    cluster = [];
    clusterEnd = -1;
  };

  for (const item of sorted) {
    if (cluster.length && item.start_minute >= clusterEnd) flush();
    cluster.push(item);
    clusterEnd = Math.max(clusterEnd, item.end_minute);
  }
  flush();
  return result;
}

export function visibleWindow(
  blocks: { start_minute: number; end_minute: number }[],
  fullDay: boolean,
) {
  if (fullDay) return { start: 0, end: 1440 };
  const early = blocks.some((b) => b.start_minute < STUDY_WINDOW_START);
  return {
    start: early ? 0 : STUDY_WINDOW_START,
    end: STUDY_WINDOW_END,
  };
}

export function monthGrid(day: string) {
  const first = `${day.slice(0, 7)}-01`;
  const start = weekStart(first);
  return Array.from({ length: 42 }, (_, i) => addDays(start, i));
}

export function weekDays(day: string) {
  const start = weekStart(day);
  return Array.from({ length: 7 }, (_, i) => addDays(start, i));
}

export function scheduledMinutes(
  blocks: { start_minute: number; end_minute: number }[],
) {
  return blocks.reduce((n, b) => n + (b.end_minute - b.start_minute), 0);
}

export function taskDurationMinutes(estimated: number | null | undefined) {
  if (estimated && estimated > 0) return Math.min(1440, Math.round(estimated));
  return DEFAULT_BLOCK_MINUTES;
}

export function uniqueWeekdays(days: number[]) {
  return [...new Set(days.filter((d) => d >= 1 && d <= 7))].sort((a, b) => a - b);
}

export const WEEKDAY_LABELS = ["一", "二", "三", "四", "五", "六", "日"] as const;
