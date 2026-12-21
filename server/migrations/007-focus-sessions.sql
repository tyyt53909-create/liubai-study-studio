-- Checkpoint notes and manually logged study sessions. Re-runnable.
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS note text NOT NULL DEFAULT '';
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'TIMER';
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='sessions_source_check') THEN
  ALTER TABLE sessions ADD CONSTRAINT sessions_source_check CHECK (source IN ('TIMER','MANUAL'));
 END IF;
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='sessions_note_len') THEN
  ALTER TABLE sessions ADD CONSTRAINT sessions_note_len CHECK (char_length(note) <= 200);
 END IF;
END $$;
CREATE INDEX IF NOT EXISTS sessions_task_ended ON sessions(task_id, ended_at DESC NULLS LAST, started_at DESC);

-- Task events stay immutable, so a deleted session leaves its old session_id in place.
DO $$
DECLARE con text;
BEGIN
 SELECT c.conname INTO con
 FROM pg_constraint c
 JOIN pg_class t ON t.oid = c.conrelid
 WHERE t.relname = 'task_events' AND c.contype = 'f'
   AND pg_get_constraintdef(c.oid) LIKE '%REFERENCES sessions%';
 IF con IS NOT NULL THEN
  EXECUTE format('ALTER TABLE task_events DROP CONSTRAINT %I', con);
 END IF;
END $$;

-- Manual logs insert an already-stopped session; record a stop event instead of a start.
CREATE OR REPLACE FUNCTION session_audit_event() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE event_kind text;
BEGIN
 IF TG_OP='INSERT' THEN
  event_kind := CASE WHEN NEW.state IN ('STOPPED','COMPLETED') THEN 'SESSION_STOPPED' ELSE 'SESSION_STARTED' END;
 ELSIF OLD.state=NEW.state THEN RETURN NEW;
 ELSIF NEW.state IN ('STOPPED','COMPLETED') THEN event_kind='SESSION_STOPPED';
 ELSIF NEW.state='PAUSED' THEN event_kind='SESSION_PAUSED';
 ELSE event_kind='SESSION_RESUMED'; END IF;
 INSERT INTO task_events(task_id,kind,session_id,occurred_at) VALUES(NEW.task_id,event_kind,NEW.id,COALESCE(NEW.ended_at, clock_timestamp()));
 UPDATE tasks SET updated_at=clock_timestamp() WHERE id=NEW.task_id;
 RETURN NEW;
END $$;
