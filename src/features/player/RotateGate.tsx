import { useState } from 'react'
import BrandLogo from '../../shared/ui/BrandLogo'

/* ── שער הסיבוב — "סובבו את המכשיר למצב אופקי" ──────────────────────────────
   מוצג בכל מסכי האתר כשמדובר במכשיר מובייל/מגע במצב לאורך (ראו useMobileMode).

   למה overlay ולא נעילת אוריינטציה בלבד: `screen.orientation.lock()` דורש fullscreen
   ואינו נתמך ב-Safari iOS כלל — כלומר לא עובד באייפון. הדרך היחידה שעובדת בכל מקום
   היא לבקש מהמשתמש לסובב, ובאנדרואיד להציע כפתור "מסך מלא" שמנסה גם לסובב אוטומטית. */

/* fullscreen מרוויח את הגובה שתופסת שורת הכתובת — קריטי כשהגובה ברוחב הוא
   ~375px. דורש מחווה של המשתמש, ולכן מוצע ככפתור. Safari iOS אינו תומך
   ב-requestFullscreen על אלמנט רגיל, ולכן הכפתור מוצג רק אם ה-API קיים. */
const canFullscreen = () =>
  typeof document !== 'undefined' &&
  !!document.documentElement.requestFullscreen &&
  !document.fullscreenElement

/* שער הסיבוב מוצג כהמלצה חוסמת-ניתנת-לדילוג אך ורק בנגן השיעור (/play/:questId).
   עמוד הבית, הרשמה, סליקה, הצטרפות ומסמכים משפטיים נשארים פתוחים תמיד במובייל אנכי. */
export function isLandscapePreferredRoute(pathname: string): boolean {
  return pathname.startsWith('/play/')
}

export default function RotateGate({ onDismiss }: { onDismiss?: () => void }) {
  const [fsAsked, setFsAsked] = useState(false)

  async function goFullscreen() {
    try {
      await document.documentElement.requestFullscreen()
      const orient = screen.orientation as { lock?: (mode: string) => Promise<void> } | undefined
      await orient?.lock?.('landscape')
    } catch {
      /* נדחה/לא נתמך — לא מפריע, ההנחיה לסיבוב עומדת בפני עצמה */
    }
    setFsAsked(true)
  }

  return (
    <div
      dir="rtl"
      role="alertdialog"
      aria-label="נדרש מצב אופקי"
      data-rotate-gate="true"
      style={{
        position: 'fixed', inset: 0, zIndex: 9999,
        display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
        gap: '1.4rem', padding: '2rem 1.5rem',
        /* safe-area — במצב לאורך ה-notch למעלה והסרגל למטה */
        paddingTop: 'calc(2rem + env(safe-area-inset-top))',
        paddingBottom: 'calc(2rem + env(safe-area-inset-bottom))',
        background: 'var(--page-background)',
        textAlign: 'center', fontFamily: 'var(--font-display)',
      }}
    >
      <style>{`
        @keyframes rg-tilt {
          0%, 18%   { transform: rotate(0deg); }
          42%, 68%  { transform: rotate(-90deg); }
          92%, 100% { transform: rotate(-90deg); }
        }
        @keyframes rg-glow {
          0%, 100% { transform: scale(1); }
          50%      { transform: scale(1.08); }
        }
        .rg-phone { animation: rg-tilt 3.4s cubic-bezier(.6,0,.3,1) infinite; transform-origin: 50% 50%; }
        .rg-halo  { animation: rg-glow 3.4s ease-in-out infinite; }
        @media (prefers-reduced-motion: reduce) {
          .rg-phone { animation: none; transform: rotate(-90deg); }
          .rg-halo  { animation: none; }
        }
      `}</style>

      {/* לוגו המותג */}
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4 }}>
        <BrandLogo height={68} clear={false} />
        <div dir="ltr" style={{ fontSize: 22, fontWeight: 900, letterSpacing: '0.06em', color: 'var(--color-ink)', lineHeight: 1 }}>
          HOLO<span style={{ color: 'var(--color-machine-deep)' }}>ACADEMY</span>
        </div>
      </div>

      {/* אייקון הטלפון המסתובב + הילה */}
      <div style={{ position: 'relative', width: 124, height: 124, display: 'grid', placeItems: 'center' }}>
        <div
          className="rg-halo"
          style={{
            position: 'absolute', inset: 0, borderRadius: '50%',
            background: 'var(--color-machine-tint)', pointerEvents: 'none',
          }}
        />
        <svg className="rg-phone" width="72" height="112" viewBox="0 0 72 112" fill="none" aria-hidden="true">
          <rect x="2.5" y="2.5" width="67" height="107" rx="11"
            strokeWidth="3" style={{ stroke: 'var(--color-ink)', fill: 'var(--color-surface)' }} />
          <rect x="10" y="13" width="52" height="80" rx="4" style={{ fill: 'var(--color-machine-tint)' }} />
          <circle cx="36" cy="101" r="4.5" style={{ fill: 'var(--color-human)' }} />
          <rect x="26" y="7" width="20" height="3" rx="1.5" style={{ fill: 'var(--color-line-strong)' }} />
        </svg>
      </div>

      <div>
        <h1 style={{
          margin: 0, fontSize: 'clamp(1.35rem, 6.2vw, 1.85rem)', fontWeight: 900, lineHeight: 1.25,
          color: 'var(--color-machine-deep)',
        }}>
          סובבו את המכשיר למצב אופקי
        </h1>
        <p style={{
          margin: '.7rem 0 0', fontSize: 'clamp(.92rem, 3.8vw, 1.05rem)', fontWeight: 500,
          color: 'var(--color-ink)', lineHeight: 1.6, maxWidth: '22rem',
        }}>
          השיעורים בנויים לחוויה הטובה ביותר במסך רחב — מומלץ לסובב את המכשיר לרוחב.
        </p>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10 }}>
        {canFullscreen() && !fsAsked && (
          <button
            type="button"
            className="holo-button"
            onClick={goFullscreen}
            style={{
              minHeight: 44, padding: '.7rem 1.4rem',
              fontFamily: 'var(--font-display)', fontSize: '.95rem', fontWeight: 700,
            }}
          >
            ⛶ מסך מלא
          </button>
        )}
        {onDismiss && (
          <button
            type="button"
            onClick={onDismiss}
            style={{
              minHeight: 44, padding: '.55rem 1.1rem',
              background: 'transparent', border: 'none', cursor: 'pointer',
              color: 'var(--color-muted)', textDecoration: 'underline',
              fontFamily: 'var(--font-body)', fontSize: '.92rem', fontWeight: 600,
            }}
          >
            המשיכו במצב אנכי בכל זאת
          </button>
        )}
      </div>
    </div>
  )
}
