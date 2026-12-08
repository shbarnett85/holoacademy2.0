-- הוספת מקצוע "מחשבים" והסבת שיעורים שלא סווגו אל "אחר/שונה"
BEGIN;

UPDATE subjects SET sort_order = 16 WHERE code = 'other';

INSERT INTO subjects (code, name_he, sort_order)
VALUES ('computers', 'מחשבים', 15)
ON CONFLICT (code) DO UPDATE SET name_he = EXCLUDED.name_he, sort_order = EXCLUDED.sort_order, active = true;

INSERT INTO subject_legacy_map (legacy_name, subject_code) VALUES
  ('מחשבים', 'computers'),
  ('לא סווג', 'other')
ON CONFLICT (legacy_name) DO NOTHING;

-- כל שיעור ללא סיווג (subject_id IS NULL) הופך אוטומטית ל-"אחר/שונה"
UPDATE quests
   SET subject_id = (SELECT id FROM subjects WHERE code = 'other'),
       subject = 'אחר/שונה'
 WHERE subject_id IS NULL;

COMMIT;
