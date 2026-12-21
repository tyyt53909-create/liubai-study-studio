import type { PoolClient } from "pg";
import type { Exam, ExamCoverage, ExamDetail, Task } from "../../shared/domain.ts";
import { Problem } from "./common.ts";
type Db = Pick<PoolClient, "query">;

export async function examSummaries(c: Db, examId?: string): Promise<Exam[]> {
  const exams = (
    await c.query(
      `SELECT e.*,
 COALESCE(array_agg(et.task_id::text ORDER BY et.created_at,et.task_id) FILTER (WHERE et.task_id IS NOT NULL),'{}') AS task_ids,
 COUNT(t.id) FILTER (WHERE t.status<>'CANCELLED')::int AS task_count,
 COUNT(t.id) FILTER (WHERE t.status='COMPLETED')::int AS done_count
 FROM exams e LEFT JOIN exam_tasks et ON et.exam_id=e.id LEFT JOIN tasks t ON t.id=et.task_id
 WHERE ($1::uuid IS NULL OR e.id=$1)
 GROUP BY e.id ORDER BY e.exam_date NULLS LAST,e.created_at,e.id`,
      [examId ?? null],
    )
  ).rows;
  const logged = (
    await c.query(
      `SELECT et.exam_id,COALESCE(SUM(EXTRACT(EPOCH FROM(i.end_at-i.start_at)))/60,0)::float8 AS logged
 FROM exam_tasks et JOIN sessions s ON s.task_id=et.task_id JOIN intervals i ON i.session_id=s.id
 WHERE i.end_at IS NOT NULL AND ($1::uuid IS NULL OR et.exam_id=$1) GROUP BY et.exam_id`,
      [examId ?? null],
    )
  ).rows;
  const byExam = new Map(logged.map((r) => [r.exam_id, Number(r.logged)]));
  return exams.map((e) => ({ ...e, logged: byExam.get(e.id) ?? 0 }));
}

export async function examDetail(c: Db, examId: string): Promise<ExamDetail> {
  const [exam] = await examSummaries(c, examId);
  if (!exam) throw new Problem("找不到此考試", 404);
  const tasks = (
    await c.query(
      `SELECT t.* FROM exam_tasks et JOIN tasks t ON t.id=et.task_id WHERE et.exam_id=$1 ORDER BY et.created_at,t.id`,
      [examId],
    )
  ).rows as Task[];
  const totals = (
    await c.query(
      `SELECT s.task_id,COALESCE(SUM(EXTRACT(EPOCH FROM(i.end_at-i.start_at)))/60,0)::float8 AS total
 FROM sessions s JOIN intervals i ON i.session_id=s.id WHERE s.task_id=ANY($1::uuid[]) AND i.end_at IS NOT NULL GROUP BY s.task_id`,
      [tasks.map((t) => t.id)],
    )
  ).rows;
  return {
    exam,
    tasks,
    totals: Object.fromEntries(totals.map((r) => [r.task_id, Number(r.total)])),
    coverage: await coverage(c, exam, tasks),
  };
}

// Latest recorded study per subject/topic: a Review or any timed interval on a task with that classification.
async function coverage(c: Db, exam: Exam, tasks: Task[]): Promise<ExamCoverage[]> {
  const relevant = tasks.filter((t) => t.status !== "CANCELLED" && t.subject_id);
  const subjects = new Set(relevant.map((t) => t.subject_id!));
  if (exam.subject_id) subjects.add(exam.subject_id);
  if (!subjects.size) return [];
  const ids = [...subjects];
  const topics = new Map<string, Set<string>>(ids.map((s) => [s, new Set()]));
  for (const t of relevant) if (t.topic_id) topics.get(t.subject_id!)!.add(t.topic_id);
  if (exam.subject_id)
    for (const r of (
      await c.query("SELECT id FROM topics WHERE subject_id=$1", [exam.subject_id])
    ).rows)
      topics.get(exam.subject_id)!.add(r.id);
  const latest = (
    await c.query(
      `SELECT subject_id,topic_id,MAX(at) AS last_at FROM (
 SELECT subject_id,topic_id,reviewed_at AS at FROM reviews WHERE subject_id=ANY($1::uuid[])
 UNION ALL
 SELECT t.subject_id,t.topic_id,COALESCE(i.end_at,now()) FROM intervals i JOIN sessions s ON s.id=i.session_id JOIN tasks t ON t.id=s.task_id WHERE t.subject_id=ANY($1::uuid[])
 ) x GROUP BY subject_id,topic_id`,
      [ids],
    )
  ).rows as { subject_id: string; topic_id: string | null; last_at: Date }[];
  const iso = (d: Date | undefined) => (d ? new Date(d).toISOString() : null);
  const max = (rows: typeof latest) =>
    rows.reduce<Date | undefined>(
      (m, r) => (!m || new Date(r.last_at) > m ? new Date(r.last_at) : m),
      undefined,
    );
  const openIn = (subjectId: string, topicId?: string) =>
    relevant.filter(
      (t) =>
        t.subject_id === subjectId &&
        (!topicId || t.topic_id === topicId) &&
        t.status !== "COMPLETED",
    ).length;
  const oldestFirst = (a: { last_at: string | null }, b: { last_at: string | null }) =>
    a.last_at === b.last_at ? 0 : !a.last_at ? -1 : !b.last_at ? 1 : a.last_at.localeCompare(b.last_at);
  return ids.map((subjectId) => ({
    subject_id: subjectId,
    last_at: iso(max(latest.filter((r) => r.subject_id === subjectId))),
    open_count: openIn(subjectId),
    topics: [...topics.get(subjectId)!]
      .map((topicId) => ({
        topic_id: topicId,
        last_at: iso(
          max(latest.filter((r) => r.subject_id === subjectId && r.topic_id === topicId)),
        ),
        open_count: openIn(subjectId, topicId),
      }))
      .sort(oldestFirst),
  }));
}
