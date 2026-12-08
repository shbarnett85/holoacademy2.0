-- ============================================================================
-- HoloAcademy — נעילת גישת anon לטבלת users (פרטיות תלמידים ו-PIN)
-- הרצה חד-פעמית ב-Supabase SQL Editor (בטוח להרצה חוזרת).
-- כל גישת השרת עוברת דרך service_role ולכן אינה מושפעת.
-- ============================================================================

ALTER TABLE users ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "users_public_select_active" ON users;
