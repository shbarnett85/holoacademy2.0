/* מסך הסיום, "סוף הפרק": שני מצבים בלבד — הסיפור נסגר (3 גבישים שלמים ומעלה), או הסיפור נשאר פתוח. 5 גבישים: אותו סוף, עם זוהר מיוחד.
   כפתור אחד: "חזרה לספרייה" (המסך הראשי של מי שמשחק). "שחקו שוב" הוא קישור בדיו מתחתיו, ולחיצה על הפורטל בסיפור פתוח.
   משפטי צמיחה בלבד: בלי רמת קושי, בלי אחוזים ובלי השוואה לאחרים.
   גבישי הכיתה נטענים אחרי שהמשחק נשמר. במשחק בלי session (מקרן, מבקר) אין גבישי כיתה ואין מסע. */
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { GEM_TOTAL, gemFill, gemsValue, storyState, wholeGems, type JourneyLesson } from '../../shared/lib/gemModel'
import { Gem } from '../../shared/ui/Gem'
import { gemTier } from '../../shared/lib/gemTier'
import { labMoodsOf } from '../../shared/lib/holoMoods'
import { usesStoryFont } from '../../shared/lib/storyFont'
import LabStage from './lab/LabStage'
import { lessonHasNarration } from './drHoloClips'
import { labPortalImages } from './lab/labComposition'
import { cannons, clearFx, confetti, cfg, prefersReducedMotion, sounds } from './gameFeel/engine'
import { growthCounts } from './gameFeel/points'
import { END_TEXT } from './gameFeel/text'
import { SubjectJourney } from './Journey'
import { progressFill, progressTrack } from '../../styles/ui'
import type { ChallengeResult, EndingScene, GameData } from './useGameEngine'
import { useNarration } from './useNarration'
import NarrationHeader from './NarrationHeader'
import HoloSpeechBubble from './HoloSpeechBubble'
import { MathText } from '../../shared/ui/MathText'
import { getStudentToken } from '../../shared/lib/studentSession'

interface ClassGems { available: boolean; classGems?: number; mine?: number; target?: number }

function authHeaders(): Record<string, string> {
  const token = getStudentToken()
  return token ? { Authorization: `Bearer ${token}` } : {}
}

/* הגבישים קופצים למקומם אחרי התרועה, אחד אחרי השני */
const GEM_POP_START_MS = 1250
const GEM_POP_STEP_MS = 230

export default function EndScreen({ gameData, questId, questTitle, results, gemPoints, gemPossible, hasSession, saved, onPlayAgain, onExit, onHome, secondaryAction, footer }: {
  gameData: GameData
  questId?: string
  questTitle: string
  results: ChallengeResult[]
  gemPoints: number
  gemPossible: number
  /* התלמיד/ה מחובר/ת ויש session: גבישי הכיתה והמסע רלוונטיים */
  hasSession: boolean
  /* מסתיימת כשהמשחק נשמר בשרת */
  saved?: Promise<void> | null
  onPlayAgain: () => void
  /* לא בשימוש עוד: הכפתור היחיד הוא onHome. נשאר כדי לא לשבור קריאות קיימות */
  onExit?: () => void
  /* "חזרה לספרייה", וגם לחיצה על הפורטל בסיפור שנסגר: המסך הראשי של מי שמשחק (תלמיד, מורה, או האתר למבקר) */
  onHome?: () => void
  /* פעולה משנית בשורה של "חזרה לספרייה" (בשיעורי הדגמה: "שתפו בוואטסאפ" משמאל) */
  secondaryAction?: ReactNode
  /* פוטר למבקרים (הזמנה למורים) */
  footer?: ReactNode
}) {
  const whole = wholeGems(gemPoints, gemPossible)
  const value = gemsValue(gemPoints, gemPossible)
  const state = storyState(whole, gemPossible)
  const closed = state !== 'open'
  const ending: EndingScene | undefined = closed ? gameData.endingGood : gameData.endingBad
  const reduced = prefersReducedMotion()
  const popIn = !reduced && cfg().holo
  const portalSrc = labPortalImages(gameData.scenes, gameData.entrySceneId).opening
  const radiant = state === 'radiant'
  const moods = labMoodsOf(gameData.holoMoods)
  const hasNarration = useMemo(() => lessonHasNarration(gameData), [gameData])
  /* go: הבמה מוכנה (LabStage: onSettled), ורק עכשיו הכיסוי הלבן מתחיל לרדת, המצלמה נסוגה, נשמעת התרועה, נורה הקונפטי
     והחלון והגבישים קופצים. עד אז הכול נבנה מתחת לכיסוי אטום, כך שהעבודה הכבדה של ההחלפה לא נראית כקרטוע.
     בתנועה מופחתת אין כיסוי ואין תנועה, ולכן מתחילים מיד */
  const [go, setGo] = useState(reduced)
  /* קריינות מסך הסיום — ממשיכה אוטומטית אם הקריינות דלוקה מהסצנות הקודמות, וניתנת להדלקה/כיבוי */
  const narration = useNarration(ending?.audioUrl, { active: go })

  const moralIds = useMemo(() => new Set(gameData.scenes.filter((s) => s.puzzle?.type === 'moralDilemma').map((s) => s.id)), [gameData])
  const { firstTry, retried } = growthCounts(results, moralIds)

  const [classGems, setClassGems] = useState<ClassGems | null>(null)
  const [lessons, setLessons] = useState<(JourneyLesson & { subjectCode: string | null })[] | null>(null)

  /* צליל סוף פעם אחת, ואחריו כל גביש שנאסף קופץ למקומו עם צליל משלו, כל אחד גבוה מהקודם (GEM_POP_*).
     הקונפטי: שני תותחים וגשם בכניסה, ואז גל קטן כל עוד המסך פתוח (לא בלשונית מוסתרת) */
  useEffect(() => {
    if (!go) return
    sounds.end(state === 'open' ? 'open' : state === 'radiant' ? 'radiant' : 'closed')
    if (!popIn) return
    const pops = Array.from({ length: whole }, (_, i) => window.setTimeout(() => sounds.pop(i), GEM_POP_START_MS + i * GEM_POP_STEP_MS))
    return () => pops.forEach((t) => window.clearTimeout(t))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [go])
  useEffect(() => {
    if (!go || state === 'open') return
    const n = cfg().confetti
    if (!n) return
    /* פתיחה חגיגית: שני תותחי קונפטי מהפינות, ומיד אחריהם גשם קונפטי */
    cannons(state === 'radiant' ? n * 2 : Math.round(n * 1.2))
    confetti(state === 'radiant' ? n * 2 : n)
    const wave = Math.ceil((state === 'radiant' ? n : n * 0.6) / 3)
    const t = window.setInterval(() => { if (!document.hidden) confetti(wave) }, 1400)
    return () => { window.clearInterval(t); clearFx(false) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [go])
  useEffect(() => () => clearFx(false), [])

  useEffect(() => {
    if (!hasSession || !questId) return
    let cancelled = false
    const load = async () => {
      try { await saved } catch { /* נטען בכל מקרה */ }
      try {
        const [cg, as] = await Promise.all([
          fetch(`/api/sessions/class-gems/${encodeURIComponent(questId)}`, { headers: authHeaders() }).then((r) => (r.ok ? r.json() : null)),
          fetch('/api/sessions/assigned', { headers: authHeaders() }).then((r) => (r.ok ? r.json() : null)),
        ])
        if (cancelled) return
        if (cg) setClassGems(cg as ClassGems)
        if (as) setLessons((as as { quests?: (JourneyLesson & { subjectCode: string | null })[] }).quests ?? [])
      } catch { /* הפאנלים פשוט לא מוצגים */ }
    }
    void load()
    return () => { cancelled = true }
  }, [hasSession, questId, saved])

  const currentLesson = lessons?.find((l) => l.id === questId)
  const showClass = classGems?.available === true && (classGems.target ?? 0) > 0
  const showJourney = !!currentLesson

  /* שיעור קלאסי הוא שיעור בלי סיפור, ולכן גם הניסוחים של הסיום שלו */
  const T = gameData.lessonKind === 'classic' ? { ...END_TEXT, ...END_TEXT.classic } : END_TEXT
  const kicker = state === 'radiant' ? T.kickerRadiant : state === 'closed' ? T.kickerClosed : T.kickerOpen
  const goHome = onHome ?? onExit
  const narrative = ending?.narrative ?? (closed ? T.narrativeClosed : T.narrativeOpen)

  return (
    <div data-end-screen={state} data-end-go={go ? '' : undefined} className="relative" style={{ minHeight: '100dvh', display: 'grid', placeItems: 'center', padding: 'clamp(12px, 2.5vh, 24px)', overflow: 'auto' }}>
      <style>{`
        @keyframes holo-whiteout { from { opacity: 1; } to { opacity: 0; } }
        .holo-summary-whiteout { position: fixed; inset: 0; z-index: 81; pointer-events: none;
          background: var(--color-surface); }
        [data-end-go] > .holo-summary-whiteout { animation: holo-whiteout 0.45s ease-out both; }
        @keyframes end-gem-in { from { opacity: 0; transform: translateY(12px) scale(.5); } }
        .end-gem-pop { animation: end-gem-in .5s cubic-bezier(.2,1.5,.4,1) both; }
        /* החלון קופץ פנימה והכותרת "מקפצת" פעם אחת — רגע של חגיגה, ואז הכול עומד (בזמן קריאה שום דבר לא זז) */
        @keyframes end-panel-in { from { opacity: 0; transform: translateY(26px) scale(.9); } 60% { opacity: 1; transform: translateY(-6px) scale(1.03); } to { opacity: 1; transform: none; } }
        @keyframes end-title-pop { 0% { transform: scale(.4); } 55% { transform: scale(1.22) rotate(-2deg); } 78% { transform: scale(.95) rotate(1deg); } 100% { transform: none; } }
        .end-panel-pop { animation: end-panel-in .55s cubic-bezier(.2,1.2,.4,1) both; }
        .end-title-pop { display: inline-block; animation: end-title-pop .7s cubic-bezier(.2,1.3,.4,1) .25s both; }
        [data-end-screen] .holo-speech-bubble { margin-top: 2px; padding: 10px 14px 11px; }
        [data-end-screen] .holo-speech-bubble__head { font-size: 0.72rem; }
        [data-end-screen] .holo-speech-bubble__text { font-size: 0.96rem; line-height: 1.55; }
        /* טלפון לרוחב: החלון צר ונמוך, ולכן הכול נכנס בלי גלילה */
        @media (max-height: 500px) {
          [data-end-screen] .holo-panel { gap: 4px !important; padding: 8px !important; }
          [data-end-screen] .holo-panel h1 { font-size: 16px !important; }
          [data-end-screen] .holo-panel h2[data-end-title] { font-size: 12.5px !important; margin: 0 !important; flex-basis: 100%; }
          /* הכותרת והמצב בשורה אחת, והכפתור והקישור זה לצד זה: חוסכים שתי שורות של גובה */
          [data-end-screen] [data-end-head] { display: flex; flex-wrap: wrap; align-items: baseline; column-gap: 8px; }
          [data-end-screen] [data-end-head] h1 { order: -1; }
          [data-end-screen] [data-end-kicker] { font-size: 11px !important; }
          [data-end-screen] [data-end-actions] { flex-direction: row !important; align-items: center !important; gap: 12px !important; }
          [data-end-screen] [data-play-again] { font-size: 12px !important; }
          [data-end-screen] [data-class-gems], [data-end-screen] [data-end-journey], [data-end-screen] [data-end-takeaway] { padding: 5px 10px !important; }
          [data-end-screen] [data-end-takeaway] > div { font-size: 11px !important; margin-bottom: 2px !important; }
          [data-end-screen] [data-class-gems] h2, [data-end-screen] [data-end-journey] h2 { margin-bottom: 3px !important; font-size: 12px !important; }
          [data-end-screen] .holo-speech-bubble { padding: 5px 9px 6px !important; }
          [data-end-screen] .holo-speech-bubble__head { font-size: 10.5px !important; margin-bottom: 2px !important; }
          [data-end-screen] .holo-panel p, [data-end-screen] [data-growth] { font-size: 11px !important; line-height: 1.25 !important; }
          [data-end-screen] [data-end-gems] { gap: 3px !important; }
          [data-end-screen] [data-end-gems] svg { width: 24px !important; height: 24px !important; }
          [data-end-screen] [data-end-count] { font-size: 12px !important; }
          [data-end-screen] .holo-button { padding: 0.2rem 0.6rem !important; font-size: 12px !important; min-height: 32px; }
        }
        @media (prefers-reduced-motion: reduce) {
          .holo-summary-whiteout { animation: none; opacity: 0; }
          .end-gem-pop, .end-panel-pop, .end-title-pop { animation: none; }
        }
      `}</style>
      <div className="holo-summary-whiteout" aria-hidden />
      <div style={{ position: 'fixed', inset: 0 }}>
        <LabStage hold={!go} onSettled={() => setGo(true)} state={closed ? 'closed' : 'open'} portalSrc={portalSrc} mood={closed ? moods.closed : moods.open} allowTalking={hasNarration} human={radiant} onPortalClick={closed ? onHome : onPlayAgain} portalLabel={closed ? END_TEXT.back : END_TEXT.playAgain} />
      </div>

      {/* חלון לבן צף מעל המעבדה (קו דיו, פינות עגולות וצל), מורחב לכיוון מרכז המסך לטובת קריאות טקסט הסיכום */}
      <div className={`holo-panel${popIn && closed && go ? ' end-panel-pop' : ''}`} style={{ position: 'relative', width: 'min(calc((50vw - max(20.1vw, 35.7vh) - clamp(12px, 2.5vh, 24px) - 4px) * 1.665), calc(100vw - 2 * clamp(12px, 2.5vh, 24px)))', justifySelf: 'start', maxHeight: 'calc(100dvh - 2 * clamp(12px, 2.5vh, 24px))', overflowY: 'auto', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 'clamp(6px, 1.1vh, 11px)', textAlign: 'center', padding: 'clamp(14px, 2.2vh, 26px) clamp(18px, 2vw, 30px)' }}>
        {ending?.audioUrl && (
          <NarrationHeader enabled={narration.enabled} playing={narration.playing} onToggle={narration.toggle} />
        )}
        <div style={{ display: 'flex', alignItems: 'center', gap: 14, width: '100%', justifyContent: 'center' }}>
          <div data-end-head style={{ minWidth: 0, textAlign: 'start' }}>
            <div data-end-kicker style={{ fontSize: '0.72rem', fontWeight: 700, letterSpacing: '.06em', color: state === 'open' ? 'var(--color-human-deep)' : 'var(--color-machine-deep)' }}>{kicker}</div>
            <h1 className={`holo-text-glow${popIn && closed && go ? ' end-title-pop' : ''}`} data-end-heading style={{ margin: 0, fontSize: '1.35rem', fontWeight: 900, lineHeight: 1.2 }}>{T.chapterEnd}</h1>
            {/* הכותרת שהשיעור נתן לסיום שלו */}
            {ending?.title && <h2 data-end-title style={{ margin: '2px 0 0', fontSize: '1rem', fontWeight: 800, lineHeight: 1.25, color: 'var(--color-ink)', textWrap: 'balance' }}><MathText text={ending.title} /></h2>}
          </div>
        </div>
        {/* טקסט העלילה של הסיום: באותו גודל טקסט (1rem) ובגופן הסיפור כמו בעמודי השיעור; דברי ד"ר הולו בבועת דיבור ייעודית */}
        <p className={usesStoryFont(gameData.readingScale) ? 'holo-story-font' : undefined} data-end-narrative style={{ margin: 0, lineHeight: 1.55, textAlign: 'start', width: '100%', fontSize: '1rem' }}>
          <MathText text={narrative} />
        </p>
        {ending?.drHoloDialog?.trim() && (
          <HoloSpeechBubble text={ending.drHoloDialog.trim()} storyFont={usesStoryFont(gameData.readingScale)} />
        )}

        {/* מוסר השכל / משפט מסכם מעורר מחשבה — מוצג במסך הסיום הסגור (3 גבישים ומעלה) */}
        {closed && ending?.takeaway?.trim() && (
          <div
            data-end-takeaway
            style={{
              width: '100%',
              textAlign: 'start',
              padding: '10px 16px',
              borderRadius: 12,
              background: 'var(--color-human-tint)',
              border: '2px solid var(--color-human-deep)',
              color: 'var(--color-ink)',
            }}
          >
            <div style={{ fontSize: '0.74rem', fontWeight: 800, color: 'var(--color-human-deep)', marginBottom: 4 }}>💡 נקודה למחשבה</div>
            <p className={usesStoryFont(gameData.readingScale) ? 'holo-story-font' : undefined} style={{ margin: 0, fontSize: '0.94rem', lineHeight: 1.55, fontWeight: 600 }}>
              <MathText text={ending.takeaway.trim()} />
            </p>
          </div>
        )}

        {gemPossible > 0 && (
          <>
            <div data-end-gems className={state === 'radiant' ? 'end-gems-radiant' : ''} dir="ltr" style={{ display: 'flex', gap: 8, justifyContent: 'center' }}>
              {Array.from({ length: GEM_TOTAL }).map((_, i) => (
                <span key={i} className={popIn && go ? 'end-gem-pop' : ''} style={{ animationDelay: `${(GEM_POP_START_MS + i * GEM_POP_STEP_MS) / 1000}s`, display: 'block' }}>
                  <Gem fill={gemFill(value, i)} size="clamp(34px, 7vh, 54px)" tier={gemTier(whole)} />
                </span>
              ))}
            </div>
            <div data-end-count style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: '0.92rem' }}>{END_TEXT.gemsCount(whole, value - whole > 1e-6)}</div>
            <ul data-growth style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 3, fontSize: '0.82rem' }}>
              {firstTry > 0 && <li>{END_TEXT.firstTry(firstTry)}</li>}
              {retried > 0 && <li>{END_TEXT.retried(retried)}</li>}
              <li style={{ color: closed ? undefined : 'var(--color-human-deep)' }}>{closed ? T.enough : END_TEXT.needMore}</li>
            </ul>
          </>
        )}

        {(showClass || showJourney) && (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 13rem), 1fr))', gap: 10, width: '100%', textAlign: 'start' }}>
            {showClass && (
              <div data-class-gems style={{ background: 'var(--color-surface)', border: '1px solid var(--color-line-strong)', borderRadius: 12, padding: '10px 14px', minWidth: 0 }}>
                <h2 style={{ margin: '0 0 6px', fontSize: '0.82rem', fontWeight: 700, color: 'var(--color-machine-deep)' }}>{END_TEXT.classTitle}</h2>
                <div style={{ ...progressTrack, height: 14, boxSizing: 'border-box' }}>
                  <i style={{ ...progressFill, display: 'block', width: `${Math.min(100, ((classGems?.classGems ?? 0) / Math.max(1, classGems?.target ?? 1)) * 100)}%` }} />
                </div>
                <p style={{ margin: '6px 0 0', fontSize: '0.76rem', lineHeight: 1.45 }}>{END_TEXT.classLine(classGems?.classGems ?? 0, classGems?.mine ?? 0, classGems?.target ?? 0)}</p>
              </div>
            )}
            {showJourney && currentLesson && lessons && (
              <div data-end-journey style={{ background: 'var(--color-surface)', border: '1px solid var(--color-line-strong)', borderRadius: 12, padding: '10px 14px', minWidth: 0 }}>
                <h2 style={{ margin: '0 0 6px', fontSize: '0.82rem', fontWeight: 700, color: 'var(--color-machine-deep)' }}>{END_TEXT.journeyTitle}</h2>
                <SubjectJourney lessons={lessons} currentId={questId ?? ''} subjectCode={currentLesson.subjectCode} />
              </div>
            )}
          </div>
        )}

        {/* כפתור ראשי: חזרה לספרייה (ובשיעורי הדגמה: שיתוף משמאלו). "שחקו שוב" הוא קישור בדיו (ניווט), לא כפתור */}
        <div data-end-actions style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8 }}>
          {(goHome || secondaryAction) && (
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'center', gap: 10 }}>
              {goHome && <button type="button" data-end-exit className="holo-button" style={{ padding: '0.55rem 1.8rem' }} onClick={goHome}>{END_TEXT.back}</button>}
              {secondaryAction}
            </div>
          )}
          <button type="button" data-play-again className="holo-link" style={{ fontSize: '0.85rem' }} onClick={onPlayAgain}>{END_TEXT.playAgain}</button>
        </div>
        {footer}
        <span className="sr-only" style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)' }}>{questTitle}</span>
      </div>
    </div>
  )
}
