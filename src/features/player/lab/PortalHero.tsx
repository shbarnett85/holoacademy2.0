/* המסך הראשון של עמוד הפתיחה ושל הבית של התלמיד: הבמה של פתיחת שיעור (LabStage) במסך מלא, עם פורטל שמציג שיעור.
   מסביב לבמה האזורים שהעמוד ממלא:
   · top     — פס לכל רוחב המסך מעל הבמה (אצל התלמיד: השלום והסיכום). בלי ערך: הבמה מתחילה מראש המסך
   · panel   — החלון הלבן הצף מימין, ברווח שבין טבעת הפורטל לקצה המסך (במסך צר: מתחת לבמה)
   · under   — על שלבי הבמה שלפני הפורטל (steps): איזה שיעור מוצג בו, וחצים להחלפה. לבקשת המשתמש, הקו העליון של הכרטיס
               תמיד על קו האור השני שלהם (--steps-y, בקואורדינטות של תמונת הספרייה). כשהבמה רחבה ונמוכה ואין לכרטיס
               מקום מתחת לקו, התמונה כולה עולה (מוקד החיתוך האנכי, focalY) עד שיש. אין כפתור כניסה: נכנסים בלחיצה על הפורטל
   · holoAction — כפתור מעל הראש של ד"ר הולו (בעמוד הפתיחה: "איפה אני?"): לרוחב באמצע הדמות (בקואורדינטות של תמונת
               הספרייה), והקצה העליון שלו על הקו העליון של החלון שמימין (לבקשת המשתמש)
   · caption — שכבת טקסט הולוגרפית על הפורטל עצמו (אצל התלמיד: מצב השיעור; בעמוד הפתיחה: "נסו עכשיו"), גם היא
               בקואורדינטות של תמונת הספרייה
   הבמה היא position: fixed, ולכן .home4-stage עם transform: היא ממלאת רק את האזור שלה, והעמוד נגלל הלאה.
   הסגנון: index.css (.home4-*); הטקסט ההולוגרפי: PortalCaption. */
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type HTMLAttributes, type ReactNode } from 'react'
import { panelStudent } from '../../../styles/ui'
import LabStage from './LabStage'
import PortalCaption, { type PortalCaptionData } from './PortalCaption'
import { OPENING_STAGE, labCover } from './labComposition'
import { CONSOLE_ASPECT, CONSOLE_DECK_PART } from './PortalConsole'
import { PORTAL_TEXT } from '../gameFeel/text'
import { clearPortalExit, pendingPortalExit } from './portalExit'

/* ד"ר הולו, בקואורדינטות של תמונת הספרייה: אמצע הדמות לרוחב, וקצת מתחת לקצה העליון שלה */
const HOLO_AT = { x: OPENING_STAGE.holo.centerX, y: OPENING_STAGE.holo.top + 18 }
/* הטקסט שעל הפורטל: במרכז הפתח (לבקשת המשתמש; היה בשליש העליון). המרכז הוא של החלק שנראה: כשהקונסולה עולה על
   תחתית הפתח, או כשראש הפתח נחתך בקצה הבמה, הטקסט באמצע מה שנשאר */
const PORTAL = OPENING_STAGE.portal.box
const CAPTION_X = PORTAL.x + PORTAL.width / 2
/* גודל האות בקואורדינטות של התמונה, והמינימום על המסך */
const CAPTION_FONT = 31
const CAPTION_FONT_MIN = 17
/* קו האור השני בשלבי הבמה שלפני הפורטל (step 2): הקו העליון של כרטיס שם השיעור */
const STEP_LINE = OPENING_STAGE.stepLine ?? PORTAL.y + PORTAL.height + 24
/* הקצה התחתון של פתח הפורטל: כשאין מקום, הקונסולה עולה עד אליו (ומכסה את שלבי הבמה), ורק אחר כך התמונה כולה עולה */
const OPENING_BOTTOM = PORTAL.y + PORTAL.height
/* הקונסולה עומדת על הרצפה לפני הפורטל, ולכן החלק העליון שלה מסתיר את תחתית הפתח. התמונה לא ממשיכה לעלות בשביל
   לחשוף את החלק הזה מגובה הקונסולה */
const BUMP_PART = 0.4
/* כמה מהפתח נשאר מעל הקצה העליון של הבמה לפני שמוותרים ונותנים לבליטה לעלות על תחתיתו */
const OPENING_TOP_MARGIN = 8
/* רוחב הקונסולה (אותו חישוב כמו ב-index.css: .home4-now), כדי לדעת את הגובה שלה לפני שהיא מוצגת ושהתמונה לא תזוז כשהיא מגיעה */
/* יציאה מהפורטל (אחרי יציאה מאמצע שיעור): כמה זמן אחרי שהכיסוי מתחיל לרדת החלון, הקונסולה והכפתורים מופיעים.
   המצלמה נסוגה 1.5 שניות, ורוב הדרך נעשית בשנייה הראשונה */
const EMERGE_UI_MS = 1000
/* הכיסוי לא נשאר יותר מזה, גם אם השיעורים או התמונה שבפורטל לא נטענו */
const EMERGE_HOLD_MAX_MS = 2500
const EMERGE_IMAGE_MAX_MS = 1200
const consoleWidth = (stageW: number, stageH: number) => Math.min(stageW - 20, Math.max(350, Math.min(740, window.innerWidth * 0.38, stageH * 0.88)))

export default function PortalHero({ portalSrc, portalDir, portalNext, portalLabel, onPortalClick, onPortalPrev, onPortalNext, onPortalHover, loading, ready = true, staticBg = false, diving = false, onDiveEnd, holoAction, caption, captionKey, captionProps, under, underProps, panel, panelClass, top }: {
  /* התמונה שבפורטל; בלי ערך הפורטל ריק */
  portalSrc?: string
  /* כיוון המעבר כשהתמונה שבפורטל מתחלפת: 1 קדימה, -1 אחורה */
  portalDir?: 1 | -1
  /* תמונות שעשויות להגיע לפורטל בלחיצה הבאה: נטענות מראש, כדי שהמעבר יתחיל מיד ולא יחכה לרשת */
  portalNext?: (string | null | undefined)[]
  /* השם של הלחיצה על הפורטל, לקוראי מסך ולמקלדת */
  portalLabel?: string
  onPortalClick?: () => void
  onPortalPrev?: () => void
  onPortalNext?: () => void
  /* העכבר או הפוקוס על הפורטל */
  onPortalHover?: (over: boolean) => void
  /* השיעור נטען לפני הכניסה אליו: על הפורטל הכיתוב "טוען" (במקום הכיתוב הרגיל, אם יש) */
  loading?: boolean
  /* השיעורים של המסך נטענו, ולכן ידוע מה מוצג בפורטל (ביציאה מהפורטל הכיסוי מחכה לזה) */
  ready?: boolean
  /* מוצג כרקע סטטי מאחורי חלון כניסה — בלי אנימציות כניסה ובלי בנייה מחדש של ד"ר הולו */
  staticBg?: boolean
  /* שיגור להמשך שיעור (useLessonLaunch): המצלמה צוללת לתוך הפורטל עד שהתמונה שבו ממלאת את המסך, והממשק שמסביב
     נמוג. onDiveEnd: הצלילה הסתיימה, ומנווטים אל העמוד */
  diving?: boolean
  onDiveEnd?: () => void
  holoAction?: ReactNode
  caption?: PortalCaptionData
  /* כשהמפתח מתחלף (שיעור אחר בפורטל) הטקסט נדלק מחדש */
  captionKey?: string
  captionProps?: HTMLAttributes<HTMLDivElement> & Record<`data-${string}`, string | undefined>
  under?: ReactNode
  underProps?: HTMLAttributes<HTMLDivElement> & Record<`data-${string}`, string | undefined>
  panel: ReactNode
  panelClass?: string
  top?: ReactNode
}) {
  const nextKey = (portalNext ?? []).filter((s): s is string => !!s && s !== portalSrc).join('|')
  useEffect(() => {
    /* טעינה מדורגת של התמונות הבאות (לפי סדר הקרבה), 2 במקביל — אחרי שהתמונה הנוכחית נטענה (או 300ms),
       כדי שלא תיווצר התנפלות של 8 הורדות מקבילות שמאטה את התמונה הראשונה שבפורטל. */
    if (!nextKey) return
    const queue = Array.from(new Set(nextKey.split('|')))
    let cancelled = false
    let idx = 0
    let active = 0
    const pump = () => {
      while (!cancelled && active < 2 && idx < queue.length) {
        const src = queue[idx++]
        active++
        const img = new Image()
        img.crossOrigin = 'anonymous'
        img.decoding = 'async'
        const done = () => { active--; pump() }
        img.onload = done
        img.onerror = done
        img.src = src
      }
    }
    const start = () => { if (!cancelled) pump() }
    let timer = 0
    if (portalSrc) {
      /* מחכים שהתמונה הראשית תסיים להיטען (או לכל היותר 300ms) לפני טעינת השאר */
      const lead = new Image()
      lead.crossOrigin = 'anonymous'
      lead.onload = () => { window.clearTimeout(timer); start() }
      lead.onerror = () => { window.clearTimeout(timer); start() }
      lead.src = portalSrc
      if (lead.complete && lead.naturalWidth > 0) { start(); return () => { cancelled = true } }
      timer = window.setTimeout(start, 300)
    } else {
      timer = window.setTimeout(start, 150)
    }
    return () => { cancelled = true; window.clearTimeout(timer) }
  }, [nextKey, portalSrc])
  const stageRef = useRef<HTMLDivElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const underRef = useRef<HTMLDivElement>(null)
  const [actionAt, setActionAt] = useState<{ left: number; top: number } | null>(null)
  const [captionAt, setCaptionAt] = useState<CSSProperties | null>(null)
  const [focalY, setFocalY] = useState(OPENING_STAGE.focal.y)
  /* הפורטל והכפתור שנכנס אליו ("שגר אותי!" בקונסולה) נדלקים יחד (לבקשת המשתמש): העכבר או הפוקוס על אחד מדליק גם את השני */
  const [portalHot, setPortalHot] = useState(false)
  const [launchHot, setLaunchHot] = useState(false)
  /* המסך עולה בתוך מעבר תזוזה (screenSwap): החלקים שלו מגיעים למקומם מהמסך הקודם, ולכן בלי אנימציות הכניסה שלהם
     ובלי בנייה מחדש של ד"ר הולו */
  const [arrived] = useState(() => staticBg || document.documentElement.hasAttribute('data-launch'))
  /* המסך עולה אחרי יציאה מאמצע שיעור (portalExit): יוצאים מהפורטל, כמו במעבר אל מסך הסיכום. hold: הבמה נבנית מתחת
     לכיסוי, והמצלמה עומדת בתוך הפורטל; out: הכיסוי יורד והמצלמה נסוגה; null: החלון, הקונסולה והכפתורים מופיעים */
  const [emerging] = useState(() => !!pendingPortalExit())
  const [emerge, setEmerge] = useState<'hold' | 'out' | null>(emerging ? 'hold' : null)
  const [settled, setSettled] = useState(false)
  useEffect(() => { clearPortalExit() }, [])
  useEffect(() => {
    if (emerge !== 'hold' || !settled || !ready) return
    let done = false
    const go = () => { if (!done) { done = true; setEmerge('out') } }
    if (!portalSrc) { const t = window.setTimeout(go, 0); return () => { done = true; window.clearTimeout(t) } }
    /* התמונה שבפורטל: המצלמה מתחילה בתוכה, ולכן הכיסוי יורד רק כשהיא מוכנה */
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.onload = img.onerror = () => { window.setTimeout(go, 120) }
    img.src = portalSrc
    const cap = window.setTimeout(go, EMERGE_IMAGE_MAX_MS)
    return () => { done = true; window.clearTimeout(cap) }
  }, [emerge, settled, ready, portalSrc])
  useEffect(() => {
    if (!emerge) return
    const t = window.setTimeout(() => setEmerge(emerge === 'hold' ? 'out' : null), emerge === 'hold' ? EMERGE_HOLD_MAX_MS : EMERGE_UI_MS)
    return () => window.clearTimeout(t)
  }, [emerge])
  const onLaunch = (e: { target: EventTarget; relatedTarget?: EventTarget | null }, over: boolean) => {
    if (!(e.target as Element).closest?.('[data-portal-launch]')) return
    if (!over && (e.relatedTarget as Element | null)?.closest?.('[data-portal-launch]')) return
    setLaunchHot(over)
  }
  const hasUnder = !!under
  useLayoutEffect(() => {
    const el = stageRef.current
    if (!el) return
    const measure = () => {
      const W = el.clientWidth, H = el.clientHeight
      const stageBox = el.getBoundingClientRect()
      const panelBox = panelRef.current?.getBoundingClientRect()
      /* מקום לכרטיס שם השיעור מתחת לקו האור השני: כשהתמונה נחתכת למעלה ולמטה (במה רחבה ונמוכה) ואין מקום,
         מוקד החיתוך יורד והתמונה כולה עולה. במסך צר החלון שמתחת לבמה עולה מעט על הקצה התחתון שלה, וגם זה נלקח בחשבון */
      const scale = Math.max(W / OPENING_STAGE.width, H / OPENING_STAGE.height)
      const spare = OPENING_STAGE.height * scale - H
      const portalX = (W - OPENING_STAGE.width * scale) * OPENING_STAGE.focal.x + CAPTION_X * scale
      /* מסך צר: החלון מתחת לבמה (ולא לצד הפורטל), ועולה מעט על הקצה התחתון שלה */
      const narrow = !!panelBox && panelBox.left < stageBox.left + portalX && panelBox.right > stageBox.left + portalX
      const covered = narrow ? Math.max(0, stageBox.bottom - panelBox!.top) : 0
      /* הקונסולה בתחתית הבמה (לבקשת המשתמש, לפי מוקאפ שלו): רק המשטח עם המקשים נראה, והקצה התחתון שלו על הקצה התחתון
         של הבמה. העמוד והבסיס מוסתרים: במסך רחב מאחורי הבאנר שמתחת לבמה, ובמסך צר מאחורי החלון */
      const fullH = underRef.current?.offsetHeight || consoleWidth(W, H) / CONSOLE_ASPECT
      const underH = fullH * CONSOLE_DECK_PART
      const need = underH + covered
      /* כמה התמונה עולה: עד שהקונסולה כולה מתחת לפתח, אבל לא עד כדי כך שראש הפתח נחתך; במקרה כזה הבליטה שבראש
         הקונסולה עולה על תחתית הפתח, ורק כשגם זה לא מספיק התמונה ממשיכה לעלות */
      const lift = (px: number) => (px + OPENING_BOTTOM * scale - H) / spare
      const keepTop = (PORTAL.y * scale - OPENING_TOP_MARGIN) / spare
      const fy = spare > 0.5 ? Math.round(Math.min(1, Math.max(OPENING_STAGE.focal.y, Math.min(lift(need), Math.max(keepTop, lift(need - BUMP_PART * underH))))) * 1000) / 1000 : OPENING_STAGE.focal.y
      setFocalY((prev) => (prev === fy ? prev : fy))
      const c = labCover(W, H, { ...OPENING_STAGE, focal: { ...OPENING_STAGE.focal, y: fy } })
      const fontSize = Math.max(CAPTION_FONT_MIN, CAPTION_FONT * c.scale)
      const openTop = Math.max(0, c.y + PORTAL.y * c.scale)
      const openBottom = Math.min(c.y + OPENING_BOTTOM * c.scale, H - need)
      /* לא עולה מעל קצה הבמה, גם כשהמסך נמוך והפורטל נחתך מלמעלה */
      setCaptionAt({ left: c.x + CAPTION_X * c.scale, top: Math.max(fontSize * 1.6, (openTop + openBottom) / 2), fontSize })
      /* נקודות ייחוס לסגנון (index.css): אמצע הפורטל, אמצע ד"ר הולו, וקו האור השני שלפני הפורטל */
      el.style.setProperty('--portal-x', `${c.x + CAPTION_X * c.scale}px`)
      el.style.setProperty('--holo-x', `${c.x + HOLO_AT.x * c.scale}px`)
      el.style.setProperty('--steps-y', `${c.y + STEP_LINE * c.scale}px`)
      /* הקונסולה: הקצה העליון שלה על קו האור השני כשיש מקום מתחתיו; אחרת היא צמודה לתחתית הבמה ועולה על השלבים */
      el.style.setProperty('--under-top', `${Math.max(0, H - need)}px`)
      el.style.setProperty('--stage-h', `${H}px`)
      const stageTop = stageBox.top
      /* הכפתור שמעל ד"ר הולו: לרוחב באמצע הדמות, והקצה העליון שלו על הקו העליון של החלון */
      setActionAt(panelBox ? { left: c.x + HOLO_AT.x * c.scale, top: panelBox.top - stageTop } : null)
    }
    measure()
    /* החלון נכנס באנימציה (הזזה והגדלה), והגופנים משנים את הגובה שלו: מודדים שוב כשהוא במקומו */
    const panel = panelRef.current
    panel?.addEventListener('animationend', measure)
    const settle = window.setTimeout(measure, 1000)
    let live = true
    void document.fonts?.ready.then(() => { if (live) measure() })
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure)
    ro?.observe(el)
    if (panel) ro?.observe(panel)
    if (underRef.current) ro?.observe(underRef.current)
    return () => { live = false; ro?.disconnect(); panel?.removeEventListener('animationend', measure); window.clearTimeout(settle) }
  }, [hasUnder])

  return (
    <section className="home4-hero" data-portal-hero data-arrived={arrived ? '' : undefined} data-emerge={emerge ?? undefined} data-diving={diving ? '' : undefined}>
      {emerge && <div className="home4-emerge-cover" aria-hidden="true" />}
      {top && <header className="home4-top" data-portal-top>{top}</header>}
      <div className="home4-body">
        <div ref={stageRef} className="home4-stage" data-portal-hot={portalHot || launchHot ? '' : undefined}>
          {/* ד"ר הולו ממתין ליד הפורטל ולא מדבר: לופ העמידה המחויך (לבקשת המשתמש), ולא "ברוכים הבאים" */}
          <LabStage state="opening" portalSrc={portalSrc} portalDir={portalDir} mood="neutral" holoAnimation="idle" holoBuild={!arrived} emerge={emerging} hold={emerge === 'hold'} leaving={diving ? 'dive' : undefined} onDiveEnd={onDiveEnd} onSettled={emerging ? () => setSettled(true) : undefined} onPortalClick={onPortalClick} onPortalPrev={onPortalPrev} onPortalNext={onPortalNext} onPortalHover={(over) => { setPortalHot(over); onPortalHover?.(over) }} onRingNavHover={onPortalHover} portalLit={launchHot} portalLabel={portalLabel} focalY={focalY} />
          {holoAction && actionAt && <div className="home4-holo-action" data-portal-holo-action style={actionAt}>{holoAction}</div>}
          {loading && captionAt ? (
            <div className="home4-caption" role="status" data-portal-loading style={captionAt}>
              <PortalCaption tone="loading" title={PORTAL_TEXT.loading} />
            </div>
          ) : caption && captionAt && (
            <div className="home4-caption" aria-hidden="true" data-portal-caption {...captionProps} style={captionAt}>
              <PortalCaption key={captionKey} {...caption} />
            </div>
          )}
          {under && <div ref={underRef} className="home4-now" data-portal-under {...underProps} onMouseOver={(e) => onLaunch(e, true)} onMouseOut={(e) => onLaunch(e, false)} onFocus={(e) => onLaunch(e, true)} onBlur={(e) => onLaunch(e, false)}>{under}</div>}
        </div>
        <div ref={panelRef} className={`home4-panel${panelClass ? ` ${panelClass}` : ''}`} data-portal-panel style={panelStudent}>{panel}</div>
      </div>
    </section>
  )
}
