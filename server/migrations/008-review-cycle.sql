-- Optional user-driven review scheduling. No SRS intervals, streaks, or automatic due dates.
CREATE INDEX IF NOT EXISTS tasks_open_reviews
  ON tasks(subject_id, topic_id, created_at)
  WHERE is_review AND status IN ('TODO', 'IN_PROGRESS');
CREATE INDEX IF NOT EXISTS sessions_task_ended
  ON sessions(task_id, ended_at DESC);
CREATE INDEX IF NOT EXISTS tasks_subject_topic
  ON tasks(subject_id, topic_id)
  WHERE subject_id IS NOT NULL;
