import type { Session, Snapshot } from "../../shared/domain";

export function sessionElapsed(s: Snapshot, session: Session | undefined, now: number) {
  if (!session) return 0;
  return (
    (session.elapsed_closed ?? 0) +
    s.intervals
      .filter((i) => i.session_id === session.id)
      .reduce(
        (n, i) =>
          n +
          (new Date(i.end_at ?? now).getTime() - new Date(i.start_at).getTime()) /
            1000,
        0,
      )
  );
}

export function checkpointOf(s: Snapshot, taskId: string) {
  return s.checkpoints?.[taskId] || s.sessions.find((x) => x.task_id === taskId)?.note || "";
}
