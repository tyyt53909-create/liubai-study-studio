import { addDays, dayStart, weekStart } from "./domain.ts";

export const BACKUP_VERSION = 1;
export const WEEK_COUNT = 4;
export const BACKUP_MAX_BYTES = 8 * 1024 * 1024;

export type WeekWindow = { start: string; end: string };

export function recentWeeks(day: string, count = WEEK_COUNT): WeekWindow[] {
  const monday = weekStart(day);
  return Array.from({ length: count }, (_, i) => {
    const start = addDays(monday, -7 * i);
    return { start, end: addDays(start, 6) };
  });
}

export type StudyInterval = {
  session_id: string;
  start_at: string;
  end_at: string | null;
};
export type StudySessionRef = { id: string; task_id: string };
export type StudyTaskRef = {
  id: string;
  subject_id: string | null;
  completed_at: string | null;
};
export type SubjectName = { id: string; name: string };

export type WeekSummary = {
  start: string;
  end: string;
  current: boolean;
  minutes: number;
  completed: number;
  subjects: { id: string | null; name: string; minutes: number }[];
};

const round1 = (n: number) => Math.round(n * 10) / 10;

export function summarizeWeeks(input: {
  day: string;
  now: number;
  weeks?: number;
  subjects: SubjectName[];
  tasks: StudyTaskRef[];
  sessions: StudySessionRef[];
  intervals: StudyInterval[];
}): WeekSummary[] {
  const windows = recentWeeks(input.day, input.weeks ?? WEEK_COUNT);
  const taskSubject = new Map(input.tasks.map((t) => [t.id, t.subject_id]));
  const sessionTask = new Map(input.sessions.map((s) => [s.id, s.task_id]));
  const names = new Map(input.subjects.map((s) => [s.id, s.name]));
  return windows.map((window, index) => {
    const from = dayStart(window.start);
    const to = dayStart(addDays(window.end, 1));
    const bySubject = new Map<string | null, number>();
    for (const interval of input.intervals) {
      const taskId = sessionTask.get(interval.session_id);
      if (!taskId) continue;
      const start = new Date(interval.start_at).getTime();
      const end = interval.end_at
        ? new Date(interval.end_at).getTime()
        : input.now;
      const overlap = Math.max(0, Math.min(end, to) - Math.max(start, from));
      if (!overlap) continue;
      const subjectId = taskSubject.get(taskId) ?? null;
      bySubject.set(subjectId, (bySubject.get(subjectId) ?? 0) + overlap / 60000);
    }
    const subjects = [...bySubject.entries()]
      .map(([id, minutes]) => ({
        id,
        name: id ? (names.get(id) ?? "未分類") : "未分類",
        minutes: round1(minutes),
      }))
      .filter((row) => row.minutes > 0)
      .sort(
        (a, b) =>
          b.minutes - a.minutes || a.name.localeCompare(b.name, "zh-Hant"),
      );
    const minutes = round1(
      [...bySubject.values()].reduce((sum, value) => sum + value, 0),
    );
    const completed = input.tasks.filter((task) => {
      if (!task.completed_at) return false;
      const at = new Date(task.completed_at).getTime();
      return at >= from && at < to;
    }).length;
    return {
      ...window,
      current: index === 0,
      minutes,
      completed,
      subjects,
    };
  });
}

const FORMULA = /^[\s]*[=+\-@]/;

export function csvCell(value: string | number | null | undefined): string {
  let text = value == null ? "" : String(value);
  if (FORMULA.test(text)) text = "'" + text;
  if (/[",\n\r]/.test(text)) return `"${text.replaceAll('"', '""')}"`;
  return text;
}

export function toCsv(
  rows: (string | number | null | undefined)[][],
): string {
  const body = rows.map((row) => row.map(csvCell).join(",")).join("\r\n");
  return "\uFEFF" + body + (body ? "\r\n" : "");
}

export type HistoryCsvRow = {
  date: string;
  subject: string;
  topic: string;
  title: string;
  minutes: number;
  note: string;
};

export function historyCsv(rows: HistoryCsvRow[]): string {
  return toCsv([
    ["日期", "科目", "課題", "任務", "實際分鐘", "續讀備註"],
    ...rows.map((row) => [
      row.date,
      row.subject,
      row.topic,
      row.title,
      row.minutes,
      row.note,
    ]),
  ]);
}

export type BackupPreview = {
  version: number;
  exported_at: string;
  subjects: number;
  exams: number;
  tasks: number;
  sessions: number;
  reviews: number;
};

export function previewBackup(data: unknown): BackupPreview {
  if (!data || typeof data !== "object" || Array.isArray(data))
    throw new Error("備份檔不是留白匯出的學習資料");
  const snapshot = data as Record<string, unknown>;
  if (snapshot.version !== BACKUP_VERSION)
    throw new Error("此備份版本不受支援");
  if (
    typeof snapshot.exported_at !== "string" ||
    Number.isNaN(Date.parse(snapshot.exported_at))
  )
    throw new Error("備份檔缺少匯出時間");
  const count = (key: string) => {
    const value = snapshot[key];
    if (!Array.isArray(value)) throw new Error("備份檔缺少學習資料");
    return value.length;
  };
  return {
    version: BACKUP_VERSION,
    exported_at: snapshot.exported_at,
    subjects: count("subjects"),
    exams: count("exams"),
    tasks: count("tasks"),
    sessions: count("sessions"),
    reviews: count("reviews"),
  };
}
