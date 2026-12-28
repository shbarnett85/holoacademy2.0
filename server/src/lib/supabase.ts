import { warn } from './log.js'
import { createClient } from '@supabase/supabase-js'

/* קליינט אדמין — משתמש ב-SERVICE_ROLE_KEY ועוקף RLS. לשימוש בצד שרת בלבד! */
const url = process.env.SUPABASE_URL
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY

if (!url || !serviceRoleKey) {
  warn('⚠ חסרים SUPABASE_URL או SUPABASE_SERVICE_ROLE_KEY ב-.env — קריאות DB ייכשלו עד שיוגדרו')
}

/* placeholder מאפשר לשרת לעלות גם בלי מפתחות — הקריאות עצמן ייכשלו עד להגדרה */
export const supabaseAdmin = createClient(
  url || 'http://localhost:54321',
  serviceRoleKey || 'placeholder-key',
  {
    auth: { autoRefreshToken: false, persistSession: false },
  },
)

/* קליינט אנונימי (anon key) — לאימות אימייל+סיסמה של צוות (signInWithPassword) ולרענון התחברות.
   ה-anon key הוא ציבורי (אותו מפתח שרץ בדפדפן).
   קליינט חדש לכל בקשה, לעולם לא משותף: הקליינט שומר בתוכו את ההתחברות האחרונה, ומאחד רענונים
   מקבילים — בקליינט משותף מורה שמרענן יחד עם מורה אחר מקבל את ה-session של האחר. */
const anonKey = process.env.SUPABASE_ANON_KEY
export const createAuthClient = () => createClient(url || 'http://localhost:54321', anonKey || 'placeholder-key', {
  auth: { autoRefreshToken: false, persistSession: false },
})

/* קליינט משותף — לסקריפטים בלבד (משתמש אחד, קריאה אחרי קריאה). אסור בנתיבי השרת:
   נאכף ב-auth.sessionIsolation.test.ts. */
export const supabaseAnon = createAuthClient()
