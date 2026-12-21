import {
  bucketForSubject,
  type Bucket,
  type Subject,
} from "../../shared/domain";

export const ESTIMATE_PRESETS = [20, 30, 45, 60] as const;

export type CapturePlace = "inbox" | "today";

export type QuickCaptureInput = {
  title: string;
  place: CapturePlace;
  day: string;
  subjectId: string;
  topicId: string;
  estimated: number | null;
  subjects: Subject[];
};

export type QuickCaptureBody = {
  title: string;
  on_date: string | null;
  subject_id: string | null;
  topic_id: string | null;
  estimated: number | null;
  note: string;
  bucket: Bucket;
  subtasks: string[];
};

/** Build the POST /tasks body. Inbox stays unscheduled; Today uses the Hong Kong day. */
export function quickCaptureBody(input: QuickCaptureInput): QuickCaptureBody {
  const subjectId = input.subjectId || null;
  const topicId = subjectId && input.topicId ? input.topicId : null;
  return {
    title: input.title.trim(),
    on_date: input.place === "today" ? input.day : null,
    subject_id: subjectId,
    topic_id: topicId,
    estimated: input.estimated,
    note: "",
    bucket: bucketForSubject(input.subjects, subjectId),
    subtasks: [],
  };
}

export function parseEstimate(raw: string): number | null | "invalid" {
  const text = raw.trim();
  if (!text) return null;
  if (!/^\d+$/.test(text)) return "invalid";
  const minutes = Number(text);
  if (minutes < 1 || minutes > 1440) return "invalid";
  return minutes;
}

export function topicsForSubject<T extends { subject_id: string }>(
  topics: T[],
  subjectId: string,
) {
  if (!subjectId) return [];
  return topics.filter((topic) => topic.subject_id === subjectId);
}
