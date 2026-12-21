-- Exam is a named preparation context over existing tasks; task rows are never copied.
CREATE TABLE IF NOT EXISTS exams(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 title text NOT NULL CHECK(length(btrim(title)) BETWEEN 1 AND 200),
 exam_date date,
 subject_id uuid REFERENCES subjects ON DELETE SET NULL,
 note text,
 status text NOT NULL DEFAULT 'active' CHECK(status IN ('active','archived')),
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS exam_tasks(
 exam_id uuid NOT NULL REFERENCES exams ON DELETE CASCADE,
 task_id uuid NOT NULL REFERENCES tasks ON DELETE CASCADE,
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(exam_id,task_id)
);
CREATE INDEX IF NOT EXISTS exam_tasks_task ON exam_tasks(task_id);
CREATE OR REPLACE FUNCTION exam_touch() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW IS DISTINCT FROM OLD THEN NEW.updated_at=clock_timestamp(); END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS exam_time ON exams;
CREATE TRIGGER exam_time BEFORE UPDATE ON exams FOR EACH ROW EXECUTE FUNCTION exam_touch();
