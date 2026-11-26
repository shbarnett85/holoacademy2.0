-- rollback של billing_subscriptions.sql: מוחק את טבלאות המנויים (כולל כל המנויים והיומן). הקוד חוזר להתנהג כאילו אין חיוב.
-- הרצה:  npm run migrate -- migrations/billing_subscriptions.rollback.sql
BEGIN;
DROP TABLE IF EXISTS billing_events;
DROP TABLE IF EXISTS subscriptions;
COMMIT;
NOTIFY pgrst, 'reload schema';
