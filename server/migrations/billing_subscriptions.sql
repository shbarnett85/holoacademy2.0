-- ============================================================================
-- HoloAcademy — מנוי אישי למורה (server/src/lib/billing, נתיב /api/billing; הכללים: src/shared/lib/billing.ts)
-- ----------------------------------------------------------------------------
-- טבלאות חדשות בלבד (additive): אין שינוי בטבלאות קיימות, ולכן הקוד הישן (prod) ממשיך לעבוד על אותו DB משותף.
-- בלי הטבלאות הקוד החדש מתנהג כאילו אין חיוב: אף חשבון לא נחסם (hasSubscriptions).
--
-- · subscriptions: שורה אחת למורה. נוצרת בפעם הראשונה שהמורה נבדק כשהחיוב מופעל, במצב trial עם trial_ends_at.
--     status: trial (ניסיון, או ניסיון שנגמר בלי מנוי) · active (שולם) · canceled (בוטל) · comp (חשבון בלי תשלום, ניתן ידנית)
--     plan: monthly / yearly; period_start / period_end: התקופה ששולמה.
--     מנוי שנתי שבוטל: period_end נסגר ברגע הביטול, ו-refund_amount הוא ההחזר היחסי. מנוי חודשי שבוטל: נשאר עד period_end.
--     provider / provider_ref: ספק הסליקה והמזהה של המנוי אצלו (לחיוב חוזר, לביטול ולהחזר). אין כאן פרטי כרטיס.
-- · billing_events: יומן של מה שקרה (ניסיון שהתחיל, תשלום, ביטול, החזר), לביקורת ולבירור מול ספק הסליקה.
-- · חוק 12: RLS מופעל **בלי policies** (חסימה מלאה ל-anon/authenticated). כל הגישה דרך service_role בשרת.
-- · user_id → users(id) ON DELETE CASCADE: מחיקת מורה מוחקת את המנוי ואת היומן שלו.
--
-- חשבון בלי תשלום למורה מסוים (פיילוט, חבר צוות):
--     INSERT INTO subscriptions (user_id, status, trial_ends_at) VALUES ('<user-id>', 'comp', now())
--       ON CONFLICT (user_id) DO UPDATE SET status = 'comp', updated_at = now();
--
-- אידמפוטנטי. rollback: billing_subscriptions.rollback.sql.
-- הרצה (ידנית, בשיגור):  npm run migrate -- migrations/billing_subscriptions.sql
-- ============================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS subscriptions (
  user_id        uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  status         text NOT NULL CHECK (status IN ('trial','active','canceled','comp')),
  plan           text CHECK (plan IN ('monthly','yearly')),
  trial_ends_at  timestamptz NOT NULL,
  period_start   timestamptz,
  period_end     timestamptz,
  canceled_at    timestamptz,
  refund_amount  numeric(8,2),
  provider       text,
  provider_ref   text,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS billing_events (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type          text NOT NULL CHECK (type IN ('trial_started','paid','canceled','refund')),
  plan          text,
  amount        numeric(8,2),
  provider      text,
  provider_ref  text,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS billing_events_user_idx ON billing_events (user_id, created_at DESC);

ALTER TABLE subscriptions  ENABLE ROW LEVEL SECURITY;
ALTER TABLE billing_events ENABLE ROW LEVEL SECURITY;

COMMIT;

NOTIFY pgrst, 'reload schema';
