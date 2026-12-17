import { useEffect, useState, useSyncExternalStore } from 'react'
import { Link, useLocation } from 'react-router-dom'
import {
  getMarketingConsent,
  hasActiveStudentSession,
  isStudentRoute,
  resolveMetaPixelId,
  setMarketingConsent,
  subscribeMarketingConsent,
} from '../lib/metaPixel'

/* באנר הסכמה מפורשת לעוגיות מדידה ושיווק (Opt-in).
   - מוצג אך ורק בעמודי מורים/שיווק (לעולם לא ב-/class, /join, /student, /play או כשפעיל סשן תלמיד).
   - מוצג רק אם אכן מוגדר Meta Pixel בסביבה והמשתמש טרם בחר. */
export default function CookieConsentBanner() {
  const { pathname } = useLocation()
  const consent = useSyncExternalStore(subscribeMarketingConsent, getMarketingConsent, () => null)
  const [pixelConfigured, setPixelConfigured] = useState(false)

  const eligible = !isStudentRoute(pathname) && !hasActiveStudentSession()

  useEffect(() => {
    if (!eligible || consent !== null) return
    let active = true
    void resolveMetaPixelId().then((id) => {
      if (active) setPixelConfigured(Boolean(id))
    })
    return () => { active = false }
  }, [eligible, consent])

  if (!eligible || consent !== null || !pixelConfigured) return null

  return (
    <aside
      dir="rtl"
      role="dialog"
      aria-label="העדפות עוגיות ופרטיות"
      data-cookie-consent
      style={{
        position: 'fixed',
        bottom: 16,
        insetInlineStart: 16,
        insetInlineEnd: 16,
        maxWidth: 540,
        marginInline: 'auto',
        zIndex: 95,
        background: 'var(--color-surface)',
        color: 'var(--color-ink)',
        border: '2px solid var(--color-ink)',
        borderRadius: 16,
        padding: '14px 18px',
        display: 'flex',
        flexDirection: 'column',
        gap: 10,
        fontFamily: 'var(--font-body)',
      }}
    >
      <p style={{ margin: 0, fontSize: 13.5, lineHeight: 1.55, color: 'var(--color-ink)' }}>
        בעמודי המורים והשיווק אנו משתמשים בעוגיות מדידה (Meta Pixel) רק לאחר אישורכם כדי לשפר את ההיכרות עם המערכת. במסכי תלמידים ובשיעורים אין שום מעקב פרסומי.{' '}
        <Link to="/privacy" style={{ color: 'var(--color-machine-deep)', fontWeight: 700, textDecoration: 'underline' }}>
          מדיניות הפרטיות
        </Link>
      </p>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, justifyContent: 'flex-end' }}>
        <button
          type="button"
          onClick={() => setMarketingConsent('denied')}
          style={{
            padding: '7px 14px',
            borderRadius: 10,
            fontSize: 13,
            fontWeight: 700,
            cursor: 'pointer',
            background: 'var(--color-surface)',
            color: 'var(--color-ink)',
            border: '1.5px solid var(--color-line-strong)',
          }}
        >
          הכרחיות בלבד
        </button>
        <button
          type="button"
          onClick={() => setMarketingConsent('granted')}
          style={{
            padding: '7px 16px',
            borderRadius: 10,
            fontSize: 13,
            fontWeight: 700,
            cursor: 'pointer',
            background: 'var(--color-machine-deep)',
            color: 'var(--color-surface)',
            border: '1.5px solid var(--color-machine-deep)',
          }}
        >
          אישור עוגיות מדידה
        </button>
      </div>
    </aside>
  )
}
