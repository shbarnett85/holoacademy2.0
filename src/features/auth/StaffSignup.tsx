import { useEffect, useState } from 'react'
import { useNavigate, Link } from 'react-router-dom'
import { apiJson } from '../../shared/lib/api'
import { trackMetaEvent } from '../../shared/lib/metaPixel'
import EntryShell, { EntryLogo } from '../../shared/ui/EntryShell'
import BrandLogo from '../../shared/ui/BrandLogo'
import EntryClose from '../../shared/ui/EntryClose'
import { fieldStyle } from '../../styles/ui'

interface School { id: string; name: string }
interface SignupResponse { ok: boolean; needsEmailVerification?: boolean; pendingApproval?: boolean }

const inputStyle: React.CSSProperties = {
  width: '100%',
  ...fieldStyle,
  borderRadius: '0.6rem',
  padding: '0.7rem 0.9rem',
}

/* מסך הרשמת מורה/מנהל — שם, אימייל, סיסמה, בית ספר.
   - בית ספר חדש: בוחרים מורה או מנהל (היוצר הבעלים של בית הספר החדש).
   - בית ספר קיים: תמיד מורה, והבקשה ממתינה לאישור מנהל בית הספר.
   בשני המסלולים צריך לאשר את כתובת המייל לפני התחברות ראשונה (אין יותר התחברות אוטומטית). */
export default function StaffSignup() {
  const navigate = useNavigate()
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [password2, setPassword2] = useState('')
  const [newSchoolName, setNewSchoolName] = useState('')
  const [schools, setSchools] = useState<School[]>([])
  /* ברירת מחדל: מורה עצמאי (כניסה מיידית בסביבת עבודה אישית ללא המתנה לאישור מנהל) */
  const [schoolId, setSchoolId] = useState('__personal__')
  const [acceptedTerms, setAcceptedTerms] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  /* אחרי הרשמה מוצלחת: מסך "בדקו את המייל" */
  const [done, setDone] = useState<{ email: string; pendingApproval: boolean } | null>(null)
  const [resent, setResent] = useState(false)

  useEffect(() => {
    apiJson<{ schools: School[] }>('/api/schools')
      .then((b) => setSchools(b.schools))
      .catch(() => { /* מורה עצמאי לא תלוי ברשימת בתי הספר */ })
  }, [])

  const isPersonal = schoolId === '__personal__'
  const isNewSchool = schoolId === '__new__'
  const passwordsMatch = password === password2
  const canSubmit = name.trim() && /\S+@\S+/.test(email) && password.length >= 6 && passwordsMatch && acceptedTerms &&
    (isPersonal ? true : isNewSchool ? newSchoolName.trim().length >= 2 : !!schoolId)

  async function submit() {
    if (busy || !canSubmit) return
    setBusy(true)
    setError(null)
    try {
      const workspaceName = isPersonal
        ? (newSchoolName.trim() || `הכיתות של ${name.trim()}`)
        : newSchoolName.trim()
      const res = await apiJson<SignupResponse>('/api/auth/staff-signup', {
        method: 'POST',
        body: JSON.stringify({
          name: name.trim(), email: email.trim(), password,
          /* כרגע ההרשמה העצמית והמנוי פתוחים למורים בלבד (מנהל מושבת עד פתיחת מסלול בתי ספר) */
          role: 'teacher',
          ...(isPersonal || isNewSchool ? { newSchoolName: workspaceName } : { schoolId }),
        }),
      })
      trackMetaEvent('CompleteRegistration', { content_name: 'teacher_signup', status: true })
      setDone({ email: email.trim(), pendingApproval: res.pendingApproval === true })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ההרשמה נכשלה')
    } finally {
      setBusy(false)
    }
  }

  async function resend() {
    if (!done) return
    setError(null)
    try {
      await apiJson('/api/auth/resend-confirmation', { method: 'POST', body: JSON.stringify({ email: done.email }) })
      setResent(true)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'השליחה נכשלה')
    }
  }

  if (done) {
    return (
      <EntryShell onClose={() => navigate('/staff/login')}>
        <div className="flex flex-col items-center justify-center p-2 gap-6">
          <div className="holo-panel holo-panel--staff entry-panel w-full max-w-sm text-center">
            <EntryClose staff onClose={() => navigate('/staff/login')} />
            <EntryLogo />
            <div style={{ fontSize: '2.4rem' }}>📧</div>
            <h1 className="holo-text-glow font-black mt-2" style={{ fontSize: '1.6rem' }}>בדקו את תיבת המייל</h1>
            <p className="mt-3 text-sm" style={{ lineHeight: 1.8 }}>
              שלחנו קישור אימות אל <b dir="ltr">{done.email}</b>.
              <br />לחצו עליו כדי לאשר את הכתובת — ורק אז אפשר להתחבר.
            </p>
            {done.pendingApproval && (
              <p className="mt-3 text-sm" style={{ lineHeight: 1.8, color: 'var(--color-human-deep)' }}>
                הצטרפות לבית ספר קיים מאושרת על ידי מנהל בית הספר. תקבלו גישה ברגע שהבקשה תאושר.
              </p>
            )}
            {error && <p className="text-sm mt-3" style={{ color: 'var(--color-wrong)' }}>⚠️ {error}</p>}
            <button className="holo-button holo-button--staff w-full mt-5" onClick={resend} disabled={resent}>
              {resent ? 'נשלח שוב ✓' : 'לא הגיע? שלחו שוב'}
            </button>
            <p className="text-sm mt-4" style={{ color: 'var(--color-muted)' }}>
              <Link to="/staff/login" className="holo-link">למסך ההתחברות</Link>
            </p>
          </div>
        </div>
      </EntryShell>
    )
  }

  return (
    <EntryShell onClose={() => navigate('/staff/login')}>
    <div className="flex flex-col items-center justify-center p-2 gap-6">
      {/* הכותרת בתוך המשטח הלבן (ולא מעליו, על המסך שמאחורי החלון), כדי שתישאר קריאה */}
      <div className="holo-panel holo-panel--staff entry-panel w-full max-w-sm">
      <EntryClose staff onClose={() => navigate('/staff/login')} />
      {/* הטופס ארוך, ולכן הלוגו לצד הכותרת ולא מעליה: כך הוא לא מאריך את החלון */}
      {/* הכותרת צמודה לימין, כדי להשאיר את הפינה השמאלית לאיקס הסגירה */}
      <div className="mb-4" style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-start', gap: 2, marginTop: -8 }}>
        <BrandLogo height={56} />
        <div>
          <h1 className="holo-text-glow font-black" style={{ fontSize: '2.2rem' }}>הרשמת צוות</h1>
          <p className="mt-1 text-sm" style={{ color: 'var(--color-muted)' }}>הרשמת מורה חדש</p>
        </div>
      </div>
        <label className="block mb-1 text-sm" style={{ color: 'var(--color-muted)' }}>שם מלא</label>
        <input value={name} onChange={(e) => setName(e.target.value)} className="mb-4" style={inputStyle} />

        <label className="block mb-1 text-sm" style={{ color: 'var(--color-muted)' }}>אימייל</label>
        <input dir="ltr" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@school.com" className="mb-4" style={inputStyle} />

        <label className="block mb-1 text-sm" style={{ color: 'var(--color-muted)' }}>סיסמה (לפחות 6 תווים)</label>
        <input dir="ltr" type="password" value={password} onChange={(e) => setPassword(e.target.value)} className="mb-4" style={inputStyle} />

        <label className="block mb-1 text-sm" style={{ color: 'var(--color-muted)' }}>אימות סיסמה</label>
        <input dir="ltr" type="password" value={password2} onChange={(e) => setPassword2(e.target.value)} className="mb-1"
          style={{ ...inputStyle, ...(password2 && !passwordsMatch ? { border: '2px solid var(--color-wrong)' } : {}) }} />
        <p className="text-xs mb-3" style={{ color: password2 && !passwordsMatch ? 'var(--color-wrong)' : 'transparent', minHeight: 16 }}>הסיסמאות אינן תואמות</p>

        <label className="block mb-1 text-sm" style={{ color: 'var(--color-muted)' }}>מסגרת הוראה</label>
        <select value={schoolId} onChange={(e) => setSchoolId(e.target.value)} className="mb-2" style={{ ...inputStyle, cursor: 'pointer' }}>
          <option value="__personal__">🧑‍🏫 מורה עצמאי (כניסה מיידית — מומלץ)</option>
          {schools.map((s) => (
            <option key={s.id} value={s.id}>🏫 הצטרפות ל־{s.name}</option>
          ))}
          <option value="__new__">➕ הקמת מרחב חדש לבית ספר…</option>
        </select>
        {isPersonal && (
          <p className="text-xs mb-3" style={{ color: 'var(--color-muted)', lineHeight: 1.6 }}>
            יוצר עבורכם סביבת עבודה אישית מיידית ליצירת שיעורים, כיתות ודוחות — ללא המתנה לאישור מנהל.
          </p>
        )}
        {isNewSchool && (
          <>
            <input value={newSchoolName} onChange={(e) => setNewSchoolName(e.target.value)} placeholder="שם בית הספר החדש"
              className="mb-3" style={inputStyle} autoFocus />
            <p className="text-xs mb-3" style={{ color: 'var(--color-muted)', lineHeight: 1.6 }}>
              חשבונות מנהל בית ספר ייפתחו בקרוב — כרגע נפתח חשבון מורה אישי מיידי.
            </p>
          </>
        )}
        {!isPersonal && !isNewSchool && (
          <p className="text-xs mb-3" style={{ color: 'var(--color-muted)', lineHeight: 1.6 }}>
            🛡️ הצטרפות לבית ספר קיים דורשת אישור של מנהל בית הספר לפני שתקבלו גישה.
          </p>
        )}

        <label className="flex items-start gap-2 mb-4 text-xs cursor-pointer" style={{ color: 'var(--color-ink)', lineHeight: 1.55 }}>
          <input
            type="checkbox"
            checked={acceptedTerms}
            onChange={(e) => setAcceptedTerms(e.target.checked)}
            style={{ marginTop: 2, accentColor: 'var(--color-machine-deep)' }}
          />
          <span>
            קראתי ואני מאשר/ת את{' '}
            <Link to="/terms" target="_blank" className="holo-link">תנאי השימוש</Link>
            {' '}ואת{' '}
            <Link to="/privacy" target="_blank" className="holo-link">מדיניות הפרטיות</Link>.
          </span>
        </label>

        {error && <p className="text-sm mb-3" style={{ color: 'var(--color-wrong)' }}>⚠️ {error}</p>}

        <button
          className="holo-button holo-button--staff w-full text-lg font-bold"
          disabled={busy || !canSubmit}
          onClick={submit}
        >
          {busy ? 'נרשם…' : 'הרשמה ←'}
        </button>

        <p className="text-sm text-center mt-4" style={{ color: 'var(--color-muted)' }}>
          כבר רשום?{' '}
          <Link to="/staff/login" className="holo-link">התחברות</Link>
        </p>
      </div>
    </div>
    </EntryShell>
  )
}
