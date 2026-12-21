-- Stable identity for the English routine subject so its display name can change freely.
ALTER TABLE subjects ADD COLUMN IF NOT EXISTS system_key text;
CREATE UNIQUE INDEX IF NOT EXISTS subjects_system_key ON subjects(system_key) WHERE system_key IS NOT NULL;
UPDATE subjects SET system_key='english'
 WHERE name='English' AND NOT EXISTS (SELECT 1 FROM subjects WHERE system_key='english');
