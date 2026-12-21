-- Time-of-day schedule blocks and weekly recurring templates. Re-runnable.
CREATE TABLE IF NOT EXISTS schedule_templates(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 title text NOT NULL CHECK(length(btrim(title)) BETWEEN 1 AND 200),
 weekdays integer[] NOT NULL,
 start_minute integer NOT NULL CHECK(start_minute BETWEEN 0 AND 1439),
 end_minute integer NOT NULL CHECK(end_minute BETWEEN 1 AND 1440),
 kind text NOT NULL CHECK(kind IN ('STUDY','FIXED','BREAK','OTHER')),
 subject_id uuid REFERENCES subjects ON DELETE SET NULL,
 notes text,
 active boolean NOT NULL DEFAULT true,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 CHECK(end_minute > start_minute),
 CHECK(cardinality(weekdays) BETWEEN 1 AND 7),
 CHECK(weekdays <@ ARRAY[1,2,3,4,5,6,7]),
 CHECK(notes IS NULL OR char_length(notes) <= 2000)
);
CREATE TABLE IF NOT EXISTS schedule_blocks(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 on_date date NOT NULL,
 start_minute integer NOT NULL CHECK(start_minute BETWEEN 0 AND 1439),
 end_minute integer NOT NULL CHECK(end_minute BETWEEN 1 AND 1440),
 title text NOT NULL CHECK(length(btrim(title)) BETWEEN 1 AND 200),
 kind text NOT NULL CHECK(kind IN ('STUDY','FIXED','BREAK','OTHER')),
 task_id uuid REFERENCES tasks ON DELETE SET NULL,
 subject_id uuid REFERENCES subjects ON DELETE SET NULL,
 notes text,
 template_id uuid REFERENCES schedule_templates ON DELETE SET NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 CHECK(end_minute > start_minute),
 CHECK(notes IS NULL OR char_length(notes) <= 2000)
);
CREATE UNIQUE INDEX IF NOT EXISTS schedule_blocks_template_day
 ON schedule_blocks(template_id, on_date) WHERE template_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS schedule_blocks_date
 ON schedule_blocks(on_date, start_minute, id);
CREATE INDEX IF NOT EXISTS schedule_blocks_task
 ON schedule_blocks(task_id) WHERE task_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS schedule_templates_active
 ON schedule_templates(active, start_minute);
CREATE OR REPLACE FUNCTION schedule_touch() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW IS DISTINCT FROM OLD THEN NEW.updated_at=clock_timestamp(); END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS schedule_block_time ON schedule_blocks;
CREATE TRIGGER schedule_block_time BEFORE UPDATE ON schedule_blocks FOR EACH ROW EXECUTE FUNCTION schedule_touch();
DROP TRIGGER IF EXISTS schedule_template_time ON schedule_templates;
CREATE TRIGGER schedule_template_time BEFORE UPDATE ON schedule_templates FOR EACH ROW EXECUTE FUNCTION schedule_touch();
