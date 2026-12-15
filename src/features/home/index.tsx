import { useEffect, useState } from 'react'
import { holdEntryOpen } from '../../shared/ui/entryMotion'
import { useNavigate } from 'react-router-dom'
import { trackFunnel } from '../../shared/lib/funnel'
import BrandIcon from '../../shared/ui/BrandIcon'
import BrandLogo from '../../shared/ui/BrandLogo'
import WhereAmI from './WhereAmI'
import Pricing from './Pricing'
import WelcomeBurst from '../../shared/ui/WelcomeBurst'
import EntryClose from '../../shared/ui/EntryClose'
import { legacySubjectToCode } from '../../shared/lib/subjects'
import { fieldStyle, infoChip, modalBackdrop, panelStudent } from '../../styles/ui'
import { enterGuestStudent } from '../../shared/lib/guestStudent'
import PortalHero from '../player/lab/PortalHero'
import PortalConsole from '../player/lab/PortalConsole'
import { preloadLesson } from '../player/lessonPreload'
import { PORTAL_TEXT } from '../player/gameFeel/text'
import { useLessonLaunch } from '../player/lab/useLessonLaunch'
import { useScreenSwap } from '../player/lab/useScreenSwap'
import { pendingPortalExit } from '../player/lab/portalExit'

/* שיעור בחלון הראווה — שיעורי ההתנסות ללא הרשמה, שמוצגים בפורטל */
interface ShowcaseQuest {
  id: string
  title: string
  subject: string | null
  gradeMin: number | null
  gradeMax: number | null
  sceneCount: number
  thumbUrl: string | null
  hasNarration?: boolean
}

/* סימן הבית: הלוגו המלא (holoacademy-logo.svg, כמו שהוא) ומתחתיו שם המותג באותיות בדיו, כי בלוגו עצמו אין אותיות.
   הגובה מ---logo-h (index.css), והשטח הנקי סביב הלוגו הוא הריפוד של BrandLogo. */
function HomeMark() {
  return (
    <div data-home-mark style={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
      <BrandLogo height="var(--logo-h, 96px)" clear={false} />
      <div aria-hidden="true" dir="ltr" style={{ fontFamily: 'var(--font-display)', fontWeight: 900, fontSize: 'var(--fs-wordmark, 46px)', lineHeight: 1, letterSpacing: '.04em', color: 'var(--color-ink)', marginTop: 6 }}>HOLO</div>
      <div aria-hidden="true" dir="ltr" style={{ fontFamily: 'var(--font-display)', fontWeight: 600, fontSize: 'calc(var(--fs-wordmark, 46px) * .3)', lineHeight: 1, letterSpacing: '.52em', marginInlineEnd: '-.52em', marginTop: 4, color: 'var(--color-machine-deep)' }}>ACADEMY</div>
    </div>
  )
}

/* cache מודול לחלון הראווה + מיקום השיעור הנוכחי — הבית מרונדר שוב כרקע חי של מסכי הכניסה בלי קפיצה */
let showcaseMemo: ShowcaseQuest[] | null = null
let showcaseCurMemo = 0

const reduceMotion =
  typeof window !== 'undefined' &&
  ((!!window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) ||
    /* override ל-QA — מדמה reduced-motion בלי לשנות הגדרת מערכת */
    new URLSearchParams(window.location.search).has('reduce-motion'))

/* שלושת השלבים: אדם מתאר → המכונה בונה → משחקים יחד. צבע התג של כל שלב לפי תפקידי הצבע
   (אנושיות / המכונה / משטח), והמספר כתוב בתוכו, כך שהצבע לא נושא משמעות לבד. */
const STEPS: { n: string; icon: 'doc' | 'crystal' | 'chart'; title: string; text: string; fill: string }[] = [
  { n: '1', icon: 'doc', title: 'כותבים נושא או מעלים PDF / צילום ספר', text: 'כל מקצוע וכל שכבה — אפשר להקליד משפט או לצלם דף מספר הלימוד.', fill: 'var(--color-human-soft)' },
  { n: '2', icon: 'crystal', title: 'ד״ר הולו יוצר שיעור הרפתקה מלא', text: 'איורים מקוריים, קריינות עברית ואתגרים מותאמים לגיל — תוך פחות מדקה.', fill: 'var(--color-machine)' },
  { n: '3', icon: 'chart', title: 'שולחים קישור קצר ורואים הכול חי', text: 'קישור למשו״ב/Classroom או קוד 6 ספרות לחדר מחשבים — בלי הרשמת תלמידים ובלי טלפונים.', fill: 'var(--color-surface)' },
]

/* כמה זמן שיעור אחד מוצג בפורטל לפני שהוא מתחלף */
const PORTAL_ROTATE_MS = 7000

/* מסך הבית — "הספרייה ההולוגרפית": המסך הראשון הוא הבמה של פתיחת שיעור במסך מלא (PortalHero). הפורטל מציג שיעור התנסות
   כהולוגרמה (מתחלף כל כמה שניות; לחיצה עליו או על "שחקו עכשיו" צוללת לתוכו ופותחת את השיעור), ד"ר הולו מקבל את הפנים,
   ומימין חלון צף עם הסימן ושתי הכניסות.
   הכול במסך אחד, בלי גלילה (לבקשת המשתמש, לפי המוקאפ שלו): פס עליון דק עם היתרונות והתקציר, הבמה, ומתחתיה באנר עם
   שלושת השלבים. במסך צר או נמוך מדי העמוד נגלל כמו קודם: הבמה, החלון, השלבים, ובסוף היתרונות (index.css: .home4-fit).
   שיעורי ההתנסות מוצגים רק בפורטל (היה גם מדף מתחתיו; הוסר לבקשת המשתמש, כי הוא הציג את אותם שיעורים פעם שנייה).
   הלוגיקה נשמרת: תלמיד → מודאל קוד כיתה → /class/:code; מורה → /staff/login; שיעור התנסות → /play/:id. */
export default function Home({ staticBg = false, pausedExternally = false }: { staticBg?: boolean; pausedExternally?: boolean } = {}) {
  const navigate = useNavigate()
  const { busy: leaving, loading, launch } = useLessonLaunch()
  const swap = useScreenSwap()
  const [guestWelcome, setGuestWelcome] = useState(false)
  const [creatorWelcome, setCreatorWelcome] = useState(false)
  const [showPricing, setShowPricing] = useState(false)
  const [showCodeModal, setShowCodeModal] = useState(false)
  const [classCode, setClassCode] = useState('')
  const [showWhere, setShowWhere] = useState(false)
  const [shake, setShake] = useState(false)
  const [showcase, setShowcase] = useState<ShowcaseQuest[]>(showcaseMemo ?? [])
  /* השיעורים של הפורטל נטענו (או שלא יגיעו): המסך מוכן למעבר תזוזה אליו (screenSwap) */
  const [showcaseReady, setShowcaseReady] = useState(!!showcaseMemo)
  useEffect(() => {
    if (showcaseMemo) return /* cache מודול — הבית מרונדר גם כרקע מסכי הכניסה, בלי הבהוב */
    fetch('/api/quests/showcase')
      .then((res) => (res.ok ? res.json() : { quests: [] }))
      .then((body: { quests?: ShowcaseQuest[] }) => { showcaseMemo = (body.quests ?? []).filter((q) => q.thumbUrl).slice(0, 8); setShowcase(showcaseMemo); setShowcaseReady(true) })
      .catch(() => { setShowcase([]); setShowcaseReady(true) })
  }, [])

  /* השיעור שבפורטל: מתחלף מעצמו, ונעצר בריחוף ובפוקוס על הפורטל ועל שם השיעור, בתנועה מופחתת ובזמן הצלילה.
     אין כפתור "שחקו עכשיו" (הוסר לבקשת המשתמש): על הפורטל מוקרן "נסו עכשיו", ולחיצה עליו צוללת לשיעור */
  /* אחרי יציאה מאמצע שיעור (portalExit) יוצאים מהפורטל של אותו שיעור, ולכן הוא זה שמוצג בו */
  const [cur, setCur] = useState(() => { const id = pendingPortalExit()?.questId; return id && showcaseMemo ? Math.max(0, showcaseMemo.findIndex((q) => q.id === id)) : showcaseCurMemo })
  useEffect(() => { showcaseCurMemo = cur }, [cur])
  const [paused, setPaused] = useState(false)
  const n = showcase.length
  const featured: ShowcaseQuest | undefined = n ? showcase[cur % n] : undefined
  useEffect(() => {
    /* גם כשחלון צף פתוח מעל הבית: השיעור שבפורטל לא מתחלף מאחוריו */
    if (n < 2 || paused || pausedExternally || showWhere || showPricing || showCodeModal || leaving || reduceMotion) return
    const t = window.setInterval(() => setCur((c) => (c + 1) % n), PORTAL_ROTATE_MS)
    return () => window.clearInterval(t)
  }, [n, paused, pausedExternally, showWhere, showPricing, showCodeModal, leaving])
  /* הכיוון של ההחלפה האחרונה: קובע את כיוון המעבר בפורטל ובשם השיעור. החלפה אוטומטית היא תמיד קדימה */
  const [dir, setDir] = useState<1 | -1>(1)
  const step = (d: 1 | -1) => { setDir(d); setCur((c) => (c + d + n) % n) }

  function play() {
    if (leaving) return
    if (featured) trackFunnel('showcase_click', featured.id)
    /* השיעור נטען כאן, מתחת לכיתוב "טוען", ורק אחר כך הצלילה לפורטל: אחריה המשחק מתחיל מיד */
    const id = featured ? featured.id : 'leonardo'
    launch(`/play/${id}`, () => preloadLesson(id))
  }

  /* ‏Escape סוגר את מודאל קוד-הכיתה — אותה התנהגות כמו כל חלונות הכניסה */
  /* חלון קוד הכיתה פתוח: המסך הבא בזרימה (מי את/ה?, EntryShell) ממשיך אותו ולא נכנס שוב בדהייה */
  useEffect(() => (showCodeModal ? holdEntryOpen() : undefined), [showCodeModal])
  useEffect(() => {
    if (!showCodeModal) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { setShowCodeModal(false); setClassCode('') } }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [showCodeModal])

  function enterClass() {
    const code = classCode.trim()
    const digitsOnly = code.replace(/[\s-]+/g, '')
    /* קוד 6 ספרות = שיתוף מהיר לכיתה (/join/:code); אחרת קוד כיתה קבוע (/class/:code) */
    if (/^\d{6}$/.test(digitsOnly)) {
      navigate(`/join/${digitsOnly}`)
      return
    }
    if (code.length < 3) { setShake(true); setTimeout(() => setShake(false), 500); return }
    navigate(`/class/${code}`)
  }

  return (
    <div dir="rtl" className="home4 home4-fit" data-home-fit data-home-ready={showcaseReady ? '' : undefined}>

      {/* ── פס עליון דק: היתרונות, כניסת מורים וכפתור הרשמה (במסך צר: בסוף העמוד) ── */}
      <div className="home4-strip" data-home-strip>
        <ul className="home4-strip-chips">
          {['עברית מלאה וניקוד לגיל', 'העלאת PDF / צילום ספר', 'שיתוף בקישור ללא טלפונים', 'בדיקת עובדות ובטיחות תוכן'].map((c) => (
            <li key={c} style={infoChip} className="home4-strip-chip"><BrandIcon name="check" size={11} /> {c}</li>
          ))}
        </ul>
        <div className="home4-strip-actions">
          <button type="button" className="holo-link home4-strip-link" onClick={() => navigate('/staff/login')}>
            כניסת מורים
          </button>
          <button type="button" className="holo-button holo-button--main holo-button--sm home4-strip-signup" onClick={() => setShowPricing(true)} data-home-pricing aria-haspopup="dialog">
            הרשמה
          </button>
        </div>
      </div>

      {/* ── הבמה: הספרייה, הפורטל, ד"ר הולו והכניסות ── */}
      <PortalHero
        portalSrc={featured?.thumbUrl ?? undefined}
        portalDir={dir}
        portalNext={showcase.map((q) => q.thumbUrl)}
        portalLabel={featured ? `נסו עכשיו: ${featured.title}` : 'נסו עכשיו את שיעור ההתנסות'}
        onPortalClick={play}
        onPortalPrev={n > 1 ? () => step(-1) : undefined}
        onPortalNext={n > 1 ? () => step(1) : undefined}
        onPortalHover={setPaused}
        loading={loading}
        ready={showcaseReady}
        staticBg={staticBg}
        holoAction={
          <button className="holo-button home4-where" onClick={() => setShowWhere(true)} data-home-where aria-haspopup="dialog" aria-label={PORTAL_TEXT.whereAmI} title={PORTAL_TEXT.whereAmI}>
            <span aria-hidden="true">?</span>
          </button>
        }
        underProps={{
          onMouseEnter: () => setPaused(true), onMouseLeave: () => setPaused(false),
          onFocusCapture: () => setPaused(true), onBlurCapture: (e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setPaused(false) },
        }}
        under={<>
          {featured && (
            <PortalConsole title={featured.title} subjectCode={featured.subject ? legacySubjectToCode(featured.subject) : undefined} hasNarration={featured.hasNarration} swapKey={featured.id} dir={dir}
              onPrev={n > 1 ? () => step(-1) : undefined} onNext={n > 1 ? () => step(1) : undefined}
              onLaunch={play} launchLabel={`${PORTAL_TEXT.launch} ${featured.title}`} fieldProps={{ 'data-home-lesson': '' }} />
          )}
        </>}
        panel={<>
          <HomeMark />
          <h1 style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clipPath: 'inset(50%)', margin: 0 }}>HoloAcademy — שיעורי הרפתקה אינטראקטיביים בעברית</h1>
          <p className="home4-tagline">הפכו כל חומר לימוד לשיעור הרפתקה תוך דקה!</p>
          <p className="home4-lead">הקלידו נושא או העלו PDF / צילום ספר — וד״ר הולו בונה שיעור עם איורים, קריינות ואתגרים לכל שכבה.</p>
          <div className="home4-doors">
            <button onClick={() => setCreatorWelcome(true)} className="holo-button holo-button--main home4-door home4-door--cta" data-home-door="create">
              <span className="home4-door-icon" aria-hidden="true">
                <BrandIcon name="spark" size={22} />
              </span>
              <span className="home4-door-text">
                <span className="home4-door-title">צרו שיעור עכשיו — בלי הרשמה</span>
                <span className="home4-door-sub">נושא, PDF או צילום ספר · חינם לניסיון</span>
              </span>
              <span className="home4-door-arrow" aria-hidden="true">←</span>
            </button>
            <button onClick={() => setShowCodeModal(true)} className="holo-button home4-door" data-home-door="student">
              <span className="home4-door-icon" aria-hidden="true">
                <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" /><circle cx="12" cy="7" r="4" />
                </svg>
              </span>
              <span className="home4-door-text">
                <span className="home4-door-title">כניסת תלמידים</span>
                <span className="home4-door-sub">קוד כיתה או קוד 6 ספרות מהמורה</span>
              </span>
              <span className="home4-door-arrow" aria-hidden="true">←</span>
            </button>
          </div>
          <div className="home4-panel-links">
            <button type="button" className="holo-link" onClick={() => navigate('/staff/login')} data-home-door="teacher"
              style={{ minHeight: 28, fontSize: 'var(--fs-chip)', fontWeight: 700 }}>
              כבר יש לכם חשבון? לכניסת מורים ←
            </button>
            {/* רק כשהשלבים מתחת למסך הראשון (מסך צר או נמוך); במסך רגיל הם כבר מוצגים מתחת לבמה */}
            <button className="holo-link home4-how-link" onClick={() => document.getElementById('home-how')?.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'start' })}
              style={{ alignSelf: 'center', minHeight: 28, fontSize: 'var(--fs-chip)', fontWeight: 600 }}>
              איך זה עובד?
            </button>
          </div>
        </>}
      />

      {/* ── הבאנר התחתון: שלושת השלבים ── */}
      <section id="home-how" className="home4-band" data-home-band>
        <h2 className="home4-band-title">שיעורי הרפתקה אינטראקטיביים — בכל מקצוע, שכבה ורמה</h2>
        <ol className="home3-step-row">
          {STEPS.map((s, i) => (
            <li key={s.n} className="home3-step">
              <div className="home3-step-card" style={panelStudent}>
                <span aria-hidden="true" className="home3-step-num" style={{ background: s.fill }}>{s.n}</span>
                <div style={{ minWidth: 0 }}>
                  <div className="home3-step-title">
                    <BrandIcon name={s.icon} size={17} style={{ color: 'var(--color-ink)', flexShrink: 0 }} />
                    <span>{s.title}</span>
                  </div>
                  <div className="home3-step-text">{s.text}</div>
                </div>
              </div>
              {i < STEPS.length - 1 && <span className="home3-step-arrow" aria-hidden="true">←</span>}
            </li>
          ))}
        </ol>
      </section>

      <footer className="home4-legal-bar" aria-label="קישורים משפטיים ויצירת קשר">
        <div className="home4-legal-links">
          <a href="/privacy" onClick={(e) => { e.preventDefault(); navigate('/privacy') }} style={{ color: 'inherit', textDecoration: 'none' }}>מדיניות פרטיות</a>
          <span aria-hidden="true">·</span>
          <a href="/terms" onClick={(e) => { e.preventDefault(); navigate('/terms') }} style={{ color: 'inherit', textDecoration: 'none' }}>תנאי שימוש</a>
          <span aria-hidden="true">·</span>
          <a href="/accessibility" onClick={(e) => { e.preventDefault(); navigate('/accessibility') }} style={{ color: 'inherit', textDecoration: 'none' }}>הצהרת נגישות</a>
          <span aria-hidden="true">·</span>
          <a href="mailto:support@holoacademy.ai" style={{ color: 'inherit', textDecoration: 'none' }}>support@holoacademy.ai</a>
        </div>
        <span className="home4-copyright" dir="ltr">© 2026 HoloAcademy</span>
      </footer>

      {showWhere && <WhereAmI onClose={() => setShowWhere(false)} />}
      {showPricing && <Pricing onClose={() => setShowPricing(false)} />}

      {/* כניסת ניסיון ליוצר השיעורים: אותה אנימציית "ברוכים הבאים" חגיגית כמו בכניסת מורים */}
      {creatorWelcome && (
        <div style={{ position: 'fixed', inset: 0, zIndex: 190, ...modalBackdrop }}>
          <WelcomeBurst name="יוצר השיעורים" role="teacher" onDone={() => navigate('/creator')} />
        </div>
      )}

      {/* כניסת אורחים: אותה אנימציית "ברוכים הבאים" של כניסת הצוות (לבקשת המשתמש), ואז הבית של התלמיד */}
      {guestWelcome && (
        <div style={modalBackdrop}>
          <WelcomeBurst name="אורחים" role="guest" onDone={() => { if (!swap('/student')) navigate('/student') }} />
        </div>
      )}

      {/* מודאל קוד כיתה */}
      {/* החלון נכנס בדהייה (index.css: entry-in); המסך שאחריו בזרימה (מי את/ה?) לא נכנס שוב (entryMotion.ts) */}
      {showCodeModal && (
        <div
          className="fixed inset-0 flex items-center justify-center entry-in-scrim"
          style={{ zIndex: 100, ...modalBackdrop }}
          onClick={() => { setShowCodeModal(false); setClassCode('') }}
        >
          <div className="entry-in-pop">
          <div
            className="entry-panel"
            onClick={(e) => e.stopPropagation()}
            style={{
              ...panelStudent, borderRadius: 20, padding: '40px 44px', width: 380, textAlign: 'center',
              animation: shake ? 'holo-shake .4s ease' : 'none',
            }}
          >
            <EntryClose onClose={() => { setShowCodeModal(false); setClassCode('') }} />
            <div className="entry-logo" data-entry-logo><BrandLogo height="var(--entry-logo-h)" /></div>
            <div style={{ fontSize: 22, fontWeight: 800, color: 'var(--color-machine-deep)', marginBottom: 8 }}>קוד כיתה או שיעור</div>
            <div style={{ fontSize: 14, color: 'var(--color-muted)', marginBottom: 28, lineHeight: 1.6 }}>הזינו קוד כיתה או קוד 6 ספרות שקיבלתם מהמורה</div>
            <input
              autoFocus
              value={classCode}
              onChange={(e) => setClassCode(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && enterClass()}
              placeholder="למשל: 482915 או demo-7b"
              maxLength={32}
              dir="ltr"
              style={{
                width: '100%', boxSizing: 'border-box', ...fieldStyle,
                borderRadius: 12, padding: '14px 18px', fontSize: 20, fontWeight: 700,
                fontFamily: 'var(--font-mono)', textAlign: 'center', letterSpacing: '.12em',
              }}
            />
            {/* הכפתור ברוחב של השדה שמעליו (לבקשת המשתמש); הסגירה היא האיקס שבפינת החלון */}
            <button onClick={enterClass} className="holo-button"
              style={{ width: '100%', marginTop: 22, padding: '12px', borderRadius: 11, cursor: classCode.trim() ? 'pointer' : 'default', opacity: classCode.trim() ? 1 : 0.7, fontFamily: 'var(--font-display)', fontSize: 15, fontWeight: 700 }}>
              כניסה ←
            </button>
            {/* בלי קוד כיתה: כניסת אורחים, עם שיעורי ההתנסות. שום דבר לא נשמר */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, margin: '20px 0 14px', color: 'var(--color-muted)', fontSize: 14 }}>
              <span style={{ flex: 1, height: 1, background: 'var(--color-line-strong)' }} />או<span style={{ flex: 1, height: 1, background: 'var(--color-line-strong)' }} />
            </div>
            <button onClick={() => { enterGuestStudent('אורחים'); setShowCodeModal(false); setGuestWelcome(true) }} className="holo-button" data-guest-enter
              style={{ width: '100%', padding: '12px', borderRadius: 11, fontFamily: 'var(--font-display)', fontSize: 16, fontWeight: 700, background: 'var(--color-surface)' }}>
              כניסת אורחים
            </button>
            <div style={{ marginTop: 8, fontSize: 14, color: 'var(--color-muted)', lineHeight: 1.5 }}>בלי קוד כיתה: שיעורים לדוגמה, וההתקדמות לא נשמרת</div>
          </div>
          </div>
        </div>
      )}
    </div>
  )
}
