-- ============================================================================
-- HoloAcademy — חדרי שיתוף מהיר לכיתה (לינק קצר + קוד 6 ספרות + לוח חי למורה)
-- הרצה חד-פעמית דרך npm run migrate -- migrations/live_rooms.sql (בטוח להרצה חוזרת).
-- ============================================================================

CREATE TABLE IF NOT EXISTS live_rooms (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text UNIQUE NOT NULL,
  quest_id uuid NOT NULL REFERENCES quests(id) ON DELETE CASCADE,
  created_by uuid NOT NULL,
  title text NOT NULL,
  scene_count int NOT NULL DEFAULT 0,
  is_open boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '24 hours')
);

CREATE INDEX IF NOT EXISTS idx_live_rooms_creator ON live_rooms(created_by, quest_id, is_open);
CREATE INDEX IF NOT EXISTS idx_live_rooms_code ON live_rooms(code);

CREATE TABLE IF NOT EXISTS live_room_participants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id uuid NOT NULL REFERENCES live_rooms(id) ON DELETE CASCADE,
  student_name text NOT NULL,
  participant_token text NOT NULL,
  current_scene_idx int NOT NULL DEFAULT 0,
  current_scene_title text,
  gems int NOT NULL DEFAULT 0,
  completed boolean NOT NULL DEFAULT false,
  joined_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz
);

CREATE INDEX IF NOT EXISTS idx_live_room_participants_room ON live_room_participants(room_id, joined_at);

ALTER TABLE live_rooms ENABLE ROW LEVEL SECURITY;
ALTER TABLE live_room_participants ENABLE ROW LEVEL SECURITY;
