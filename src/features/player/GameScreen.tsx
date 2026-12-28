import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { trackFunnel } from '../../shared/lib/funnel'
import { GemBar } from './GemBar'
import CrystalFusion from './CrystalFusion'
import { ItemSlots } from './ItemSlots'
import TopHUD from './TopHUD'
import PuzzleModal from './PuzzleModal'
import { choiceVersion, type PendingChoice } from './pendingChoice'
import ChallengeErrorBoundary from './ChallengeErrorBoundary'
import { type Placement } from './stageRouting'
import { useScenePages, type ScenePage } from './useScenePages'
import LoadingQuest from './LoadingQuest'
import SceneImageStage from './SceneImageStage'
import WormholeTransition from './WormholeTransition'
import EndScreen from './EndScreen'
import { holoStillFor, lessonHasNarration, preloadSummary } from './drHoloClips'
import LabStage from './lab/LabStage'
import ResumeCover from './lab/ResumeCover'
import { useScreenSwap } from './lab/useScreenSwap'
import { armPortalExit, hasPortal, warmPortalScreen } from './lab/portalExit'
import { labMoodsOf } from '../../shared/lib/holoMoods'
import { OPENING_STAGE, labPortalImages, stageFor } from './lab/labComposition'
import { GateUnlock, StreakBadge } from './FeelBits'
import { useGameEngine, type GameData, type EngineInitialState, type GameAnalytics } from './useGameEngine'
import type { LiveApi, ResumeState } from './usePlaySession'
import DigitalEntrance from '../../shared/components/DigitalEntrance'
import { GEM_TOTAL, effectLevelOf } from '../../shared/lib/gemModel'
import { getStudentName } from '../../shared/lib/studentSession'
import { getLiveRoomSession } from '../../shared/lib/liveRoomSession'
import { homePathForRole } from '../../shared/lib/homePath'
import { leaveWith } from '../../shared/lib/leave'
import { initSound } from '../../shared/lib/sound'
import { useNarration } from './useNarration'
import NarrationHeader from './NarrationHeader'
import HoloSpeechBubble from './HoloSpeechBubble'
import { BidiText } from '../../shared/ui/MathText'
import { clearFx, feelLevel, resetFeel, setFeelLevel, setReading, sounds, startFpsProbe } from './gameFeel/engine'
import { BOOK_TEXT } from './gameFeel/text'
import { pageMarks, pageNumberOf } from '../../shared/lib/bookPages'
import { STORY_FONT_FAMILY, usesStoryFont } from '../../shared/lib/storyFont'
import { PAGE_TEXT_IN_MS, PAGE_TEXT_OUT_MS, pageTextDelayMs, planPageTurn } from './sceneSwap'

/* יציאה מאמצע שיעור: המסך מכוסה כולו מהרגע הזה (אותו רגע כמו במעבר אל מסך הסיכום), ואז מנווטים */
const EXIT_COVERED_MS = 830
const EXIT_MAX_MS = 3000
const prefersReducedMotion = () =>
  typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

/* רצף הופעה מדורג: הטקסט של העמוד החדש מחליק פנימה (דפדוף, sceneSwap.ts) → materialize של הכפתורים. */
const PANEL_MAT_MS = PAGE_TEXT_IN_MS     /* משך הכניסה של הטקסט; הכפתורים מופיעים אחריו */

/* טקסט הסצנה. בזמן קריאה שום דבר לא זז (CLAUDE.md "תחושת משחק: כללים", כלל 1): הטקסט מוצג שלם, בלי הקלדה, בלי סמן ובלי צליל.
   אחרי שהפאנל נכנס (start) מדווחים onDone, וזה מניע את שלב הכפתורים. לחיצה על טקסט מפעילה onAdvance, כשהפעולה היחידה היא "המשך". */
const noop = () => {}
type RevealPhase = 'scene' | 'panel' | 'typing' | 'buttons'

function SceneText({ page, onAdvance, start = true, onDone }: { page: ScenePage; onAdvance?: () => void; start?: boolean; onDone?: () => void }) {
  const onDoneRef = useRef(onDone)
  useEffect(() => { onDoneRef.current = onDone })
  const key = `${page.narrative}\u0002${page.holo ?? ''}`
  useEffect(() => { if (start) onDoneRef.current?.() }, [start, key])
  return (
    <div className="relative cursor-pointer" onClick={() => { if (start) onAdvance?.() }}>
      {page.narrative && (
        <p className="text-lg leading-relaxed" style={{ color: 'var(--color-ink)', whiteSpace: 'pre-line', margin: 0 }}><BidiText text={page.narrative} /></p>
      )}
      {page.holo && <HoloSpeechBubble text={page.holo} />}
    </div>
  )
}

interface Props {
  gameData: GameData
  questTitle: string
  /* תיעוד אנליטיקה — מודל מרוכז: צבירה מקומית, שליחה אחת בסיום (best-effort) */
  initialState?: EngineInitialState
  /* שמירת מצב ביניים להמשך */
  saveResume?: (s: ResumeState) => void
  /* יציאה מאמצע שיעור: השיעור לא נסגר, והמקום נשמר להמשך (מקומית, ולתלמיד עם session גם בשרת) */
  onPause?: (s: ResumeState) => Promise<void>
  /* נקרא פעם אחת בסיום — שולח את סיכום האנליטיקה ברקע. finished=false: יציאה באמצע, לא נספרת כמשחק לגבישים */
  onComplete?: (analytics: GameAnalytics, totalScore: number, crystalsFull: number, finished: boolean) => Promise<void> | void
  /* "שחקו שוב" במסך הסיום: מתחיל משחק חדש (session חדש כשיש) */
  onPlayAgain?: (saved: Promise<void> | null) => void
  questId?: string
  /* יש session של תלמיד/ה: גבישי הכיתה והמסע */
  hasSession?: boolean
  /* עוצמת האפקטים שהמורה בחר/ה לכיתה */
  effectsLevel?: string
  /* "תצוגה חיה" של המורה (פעימה + סוף כל אתגר). undefined = אין session */
  live?: LiveApi
  /* נתיב חזרה בסיום/יציאה (ברירת מחדל: ספריית המורה) */
  backPath?: string
  /* משחק ללא session (מבקר קר / קישור משותף / מקרן) — מסך הסיום מקבל פוטר המרה:
     שיתוף וואטסאפ ו-CTA למורים ("חזרה לספרייה" מוביל את המבקר לדף הבית, שבו שאר השיעורים). לתלמיד אמיתי (יש session) — בלי פוטר. */
  visitorMode?: boolean
  /* נכנסו בצלילה לפורטל ממסך בחירת השיעורים, והשיעור כבר נטען שם: בלי מסך טעינה ובלי מעבר הכניסה, המסך הראשון מוצג מיד */
  instantStart?: boolean
  /* שיגור להמשך שיעור (לבקשת המשתמש): מסך הבחירה צלל לתוך הפורטל, שמציג את התמונה של העמוד שבו התלמיד עצר. כאן
     ממשיכים את אותה תנועה: התמונה ממלאת את המסך (במקום מסך "טוען"), חור התולעת נפתח עליה, ובהבזק הלבן העמוד עצמו */
  resumeDive?: boolean
}

/* כפתור העין — תמיד גלוי (עמום); מסתיר/מציג את ה-UI. זהה במסך המשחק ובמסך הסיום */

export default function GameScreen({ gameData, questTitle, initialState, saveResume, onPause, onComplete, onPlayAgain, questId, hasSession = false, effectsLevel, live, backPath = '/creator/library', visitorMode = false, instantStart = false, resumeDive = false }: Props) {
  const engine = useGameEngine(gameData, { initialState })
  const navigate = useNavigate()
  const swap = useScreenSwap()
  /* יציאה מאמצע שיעור התחילה: החלקיקים והכיסוי על המסך, והניווט בדרך */
  const [exiting, setExiting] = useState(false)
  const exitingRef = useRef(false)
  /* עוצמת האפקטים של הכיתה, ומדידת ביצועים בשניות הראשונות של השיעור (מחשב חלש יורד אוטומטית לעדין) */
  useEffect(() => {
    setFeelLevel(effectLevelOf(effectsLevel))
    resetFeel()
    startFpsProbe()
  }, [effectsLevel])
  const [puzzleOpen, setPuzzleOpen] = useState(false)
  const puzzleTrigger = useRef<HTMLButtonElement>(null)
  const [fusionTier, setFusionTier] = useState<null | 3 | 5>(null)
  const fusion3FiredRef = useRef(engine.crystalsFull >= 3)
  const fusion5FiredRef = useRef(engine.crystalsFull >= 5)
  const pendingAdvanceRef = useRef<null | (() => void)>(null)
  const triggerFusion = useCallback((tier: 3 | 5) => {
    if (prefersReducedMotion() || feelLevel() === 'gentle') return
    if (tier === 5) {
      if (fusion5FiredRef.current) return
      fusion3FiredRef.current = true
      fusion5FiredRef.current = true
      setFusionTier(5)
      return
    }
    if (fusion3FiredRef.current) return
    fusion3FiredRef.current = true
    setFusionTier(3)
  }, [setFusionTier])
  /* גופן הסיפור: מרמת טקסט 8 ומעלה. נטען מראש, כדי שהעמוד הראשון לא יוצג לרגע בגופן אחר */
  const storyFont = usesStoryFont(gameData.readingScale)
  useEffect(() => { if (storyFont) void document.fonts?.load(`400 1em '${STORY_FONT_FAMILY}'`, 'א').catch(() => undefined) }, [storyFont])
  /* שם התלמיד/ה לפס העליון: נקרא פעם אחת. בלי session של תלמיד (מורה, מבקר, מקרן) אין שם */
  const studentName = useMemo<string | null>(() => {
    try { return getStudentName() ?? getLiveRoomSession(questId)?.studentName ?? null } catch { return null }
  }, [questId])
  /* רצף הופעה מדורג: 'panel' (fade-in פאנל) → 'typing' (הקלדה) → 'buttons' (כפתורים).
     ביקור חוזר/reduced-motion → מתחיל מיד ב-'buttons'. skipped → דילוג מיידי לסוף. */
  /* גלילה שנצמדת לנקודת הכתיבה כל עוד ההקלדה רצה */
  /* רצף ההופעה המדורג מתחיל רק בסיום המעבר (onTransitionDone → bump). revealTick=0 בטעינה הראשונה */
  const [revealTick, setRevealTick] = useState(0)
  /* השלב שייך למעבר שבו נקבע (tick). שלב שנשאר מהעמוד הקודם לא תקף בעמוד החדש: עד שה-effect של המעבר החדש רץ,
     השלב הוא 'panel' (הטקסט מוצג, בלי כפתורים). בלי זה, 'buttons' של העמוד הקודם סימן את הטקסט החדש כנקרא
     ברינדור הראשון שלו, והכפתור הופיע, נעלם והופיע שוב (ב-StrictMode סדר ה-effects הופך את זה לגלוי). */
  const [revealState, setRevealState] = useState<{ tick: number; phase: RevealPhase }>(
    () => ({ tick: 0, phase: engine.transitionDir === 'back' || prefersReducedMotion() ? 'buttons' : 'scene' }),
  )
  const reveal: RevealPhase = revealState.tick === revealTick ? revealState.phase : 'panel'
  const setReveal = useCallback((phase: RevealPhase) => setRevealState((r) => ({ ...r, phase })), [])
  /* הכפתורים תלויים בהשלמת הטקסט בפועל ולא בשלב ה-reveal (שמאותחל ל-'buttons'
     תחת prefers-reduced-motion). שומרים את **מזהה הסצנה** שבה הטקסט הושלם ולא
     בוליאני: בוליאני נשאר true מהסצנה הקודמת — GameScreen אינו מתמאונט מחדש —
     ולכן הכפתור הבזיק בראש הסצנה החדשה עד שה-effect הספיק לאפס. הגזירה כאן
     סינכרונית, כך שאין פריים ביניים. */
  const [doneSceneId, setDoneSceneId] = useState<string | null>(null)
  /* דילוג הוא **פר-סצנה** (מזהה, לא בוליאני): בוליאני דלף לסצנה הבאה — הדילוג
     מתאפס רק ב-effect שרץ אחרי סיום המעבר, ובינתיים הסצנה החדשה עלתה עם
     instant=true, ה-Typewriter נולד "גמור", onDone ירה מיד, והכפתור הופיע על
     חלון ריק לפני שההקלדה התחילה. הצמדה ל-scene.id הופכת ערך ישן לחסר-תוקף
     באופן סינכרוני — אותו דפוס שתיקן את doneSceneId. */
  const [skipSceneId, setSkipSceneId] = useState<string | null>(null)
  /* ── רצף הכניסה: "טוען הדמיה" → חור-תולעת → פריים לבן מלא → הסצנה ──
     מסך הטעינה (שהוצג ב-Player בזמן ה-fetch) נשאר כאן כשכבת-על (z 79, מתחת
     לקנבס ולהבזק) עד אמצע הפלטו הלבן של ההבזק (~830ms: delay 720 + עליית 77
     אל תוך פלטו 77). ההסרה מתרחשת כשהמסך כולו לבן — ולכן ההחלפה בלתי-נראית,
     והלבן "נפתח" ישר אל השקופית הראשונה. */
  const [entered, setEntered] = useState(instantStart)
  /* ⚠️ חייב לפני ה-early-return של עמוד הסיכום (engine.finished): hook שמופיע
     אחרי return מותנה מדלג על עצמו ברגע הסיום — "Rendered fewer hooks than
     expected" — וכל ההדמיה קרסה ל-ErrorBoundary בדיוק במעבר לסיכום. */
  /* ── כלל אורך הטקסט לתלמיד: תיבת הטקסט **לעולם לא גוללת**. טקסט שלא נכנס בגובה התיבה (בגודל הגופן
     שנקבע — לא מוקטן) מתחלק לעמודים בגבולות משפט, עם "המשך ›" ו-"1/2". האתגר/הכפתורים מופיעים רק אחרי
     העמוד האחרון. ⚠️ ה-hooks כאן חייבים להיות לפני ה-early-return של עמוד הסיכום (engine.finished). */
  const textAreaRef = useRef<HTMLDivElement | null>(null)
  const curScene = engine.scene
  const hasSceneText = !!(curScene.narrative?.trim() || curScene.drHoloDialog?.trim())
  const pages = useScenePages(curScene.narrative ?? '', curScene.drHoloDialog, textAreaRef, hasSceneText)
  const [pageState, setPageState] = useState<{ sceneId: string; idx: number }>({ sceneId: curScene.id, idx: 0 })
  const pageIdx = pageState.sceneId === curScene.id ? Math.min(pageState.idx, Math.max(0, pages.length - 1)) : 0
  const lastPage = pageIdx >= pages.length - 1
  const pageKey = `${curScene.id}:${pageIdx}`
  const [donePageKey, setDonePageKey] = useState<string | null>(null)
  const pageDone = donePageKey === pageKey
  const goNextPage = useCallback(() => setPageState({ sceneId: curScene.id, idx: pageIdx + 1 }), [curScene.id, pageIdx])
  /* דפדוף: הטקסט של העמוד היוצא נשמר לרגע ומחליק החוצה. נגזר בזמן הרינדור (כמו prevSceneId), בלי effect */
  const shownPage: ScenePage = pages[pageIdx] ?? { narrative: curScene.narrative ?? '', ...(curScene.drHoloDialog ? { holo: curScene.drHoloDialog } : {}) }
  const shownSig = `${shownPage.narrative}\u0002${shownPage.holo ?? ''}`
  const [turnText, setTurnText] = useState<{ cur: { id: string; page: ScenePage; sig: string }; out: { id: string; page: ScenePage } | null }>({
    cur: { id: curScene.id, page: shownPage, sig: shownSig },
    out: null,
  })
  if (turnText.cur.id !== curScene.id) {
    const hadContent = !!(turnText.cur.page.narrative || turnText.cur.page.holo)
    setTurnText({ cur: { id: curScene.id, page: { narrative: '' }, sig: '' }, out: hadContent ? { id: turnText.cur.id, page: turnText.cur.page } : null })
  } else if (turnText.cur.sig !== shownSig && (shownPage.narrative || shownPage.holo)) {
    setTurnText({ ...turnText, cur: { id: curScene.id, page: shownPage, sig: shownSig } })
  }
  const clearTurnOut = useCallback(() => setTurnText((t) => (t.out ? { ...t, out: null } : t)), [])
  /* גובה אזור הפעולות שמור מראש לפי מספר הכפתורים המרבי בסצנה — כך תיבת הטקסט (ומספר העמודים) יציבה גם כשהבחירות מופיעות */
  const actionRows = Math.max(1, (curScene.puzzle ? 1 : 0) + (curScene.collectableItem ? 1 : 0))
  const setReadingPage = engine.setReadingPage
  useEffect(() => { setReadingPage(pageIdx) }, [curScene.id, pageIdx, setReadingPage])
  useEffect(() => {
    /* בלי חור-תולעת בכניסה (reduced-motion מקצר/משטח את ההבזק) — נכנסים מיד */
    if (instantStart || prefersReducedMotion() || engine.transitionType !== 'wormhole') { setEntered(true); return }
    const t = window.setTimeout(() => setEntered(true), 830)
    return () => window.clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  /* מצב עין — הסתרת ה-UI כדי לצפות בתמונת הרקע נקייה */
  /* מצב-עין הוסר: הוא נועד לנקות את הממשק מעל תמונה מלוא-מסך. עכשיו התמונה
     חיה במלבן משלה ולא מוסתרת בכלל, ולכן הכפתור איבד את תפקידו. */
  const eyeMode = false
  const preloadedRef = useRef(false)

  const { scene } = engine
  /* האם זו באמת סצנת הסיום? (אין next *וגם* זו הסצנה האחרונה במערך) — אחרת "המשך"
     משקף את חגורת הביטחון שמקשרת סצנה מנותקת לסצנה הבאה במקום לסיים */
  const isFinalScene = engine.isLinearEnd

  /* הגדלת כל טקסט-המשחק ב-80% — מוסיף קלאס ל-<html> שמגדיל את font-size של ה-root
     (כל מידות המשחק מבוססות rem וגדלות פרופורציונלית). מוסר ביציאה כדי שלא ישפיע על
     שאר האפליקציה (מורה/תלמיד). */
  useEffect(() => {
    document.documentElement.classList.add('holo-playing')
    return () => document.documentElement.classList.remove('holo-playing')
  }, [])

  /* מעבר fade-out→fade-in בין הטקסט לאתגר (החלפה inline): מעמעם את התוכן, מחליף באמצע,
     ומעלה חזרה. ~220ms לכל כיוון. */
  const [contentVisible, setContentVisible] = useState(true)
  const fadeSwap = useCallback((fn: () => void) => {
    setContentVisible(false)
    window.setTimeout(() => { fn(); setContentVisible(true) }, 220)
  }, [])

  /* פתיחת אתגר — מתעדת תחילת ניסיון ואז פותחת את האתגר ב-fade */
  const openPuzzle = useCallback(() => {
    engine.trackPuzzleAttempt()
    fadeSwap(() => setPuzzleOpen(true))
  }, [engine, fadeSwap])

  /* איסוף מפתח — אם הוא התנאי המספיק להתקדמות (פעולה-קדימה יחידה וברורה): אוסף, ואז
     ממתין לסיום אנימציית האיסוף (≈1.1ש') ועובר אוטומטית לסצנה הבאה — בלי לחיצה נוספת.
     • בחירת ניווט יחידה ופתוחה (לא נעולה) → עובר אליה (למשל "חזרו לתחנה המרכזית").
     • סצנה לינארית (nextSceneId, ללא choices/שער) → advance.
     • יותר מבחירה אחת → לא מקדם אוטומטית (התלמיד בוחר). */
  const advancingRef = useRef(false)
  /* מצב "מתקדם": בין לחיצת איסוף/המשך אוטומטי לבין המעבר בפועל — מסתיר את כל כפתורי
     הפעולה/בחירה כדי שלא יהבהבו אחרי איסוף המפתח (canCollect מתאפס → אחרת הבחירות צצות). */
  const [advancing, setAdvancing] = useState(false)
  const collectAndAdvance = useCallback(() => {
    if (advancingRef.current) return /* מניעת לחיצה כפולה → מעבר כפול */
    engine.collectCurrentItem()
    const ch = scene.choices
    const singleOpen = !!ch && ch.length === 1 && !ch[0].requiredItemIds?.length
    const linearNext = (!ch || ch.length === 0) && !!scene.nextSceneId && !engine.gateLocked
    if (!singleOpen && !linearNext) {
      /* אין פעולה-קדימה יחידה — סוגרים את האתגר, הסצנה תציג את הבחירות */
      setPuzzleOpen(false)
      return
    }
    /* מעבר אוטומטי: **משאירים את פאנל האתגר גלוי** במהלך אנימציית האיסוף, כדי שטקסט הסצנה
       לא ייטען-מחדש ויתחיל להיכתב שוב לפני המעבר. סוגרים+מעבירים רק כשהמעבר מתחיל. */
    advancingRef.current = true
    setAdvancing(true) /* מסתיר את כפתורי הבחירה/פעולה עד המעבר לסצנה הבאה */
    window.setTimeout(() => {
      setPuzzleOpen(false)
      if (singleOpen) engine.chooseChoice(ch![0])
      else engine.advance()
    }, 1100)
  }, [engine, scene])

  /* מצב ביניים לסימנייה ולסיכום המצטבר */
  const crystalsFull = engine.crystalsFull
  const sceneId = scene.id
  const labMoods = useMemo(() => labMoodsOf(gameData.holoMoods), [gameData])
  /* יציאה מהמעבדה: הסצנה במנוע כבר הוחלפה, והמעבדה נשארת מעליה עד סוף הצלילה. עדינה: דהייה בלבד. תנועה מופחתת: בלי כלום */
  const [labExit, setLabExit] = useState<'dive' | 'reveal' | null>(null)
  /* הפורטל בפתיחה עושה בדיוק מה שהכפתור הזמין עושה עכשיו: אותו כפתור, ולכן אין לוגיקה שנייה. עדיין אין כפתור: לא קורה כלום */
  const actionsRef = useRef<HTMLDivElement | null>(null)
  const [prevSceneId, setPrevSceneId] = useState(scene.id)
  /* המעבר האחרון יצא מהמעבדה (גם בתנועה מופחתת, שבה אין צלילה): צליל הפורטל ולא צליל הדפדוף */
  const [fromLab, setFromLab] = useState(false)
  if (prevSceneId !== scene.id) {
    setPrevSceneId(scene.id)
    setFromLab(prevSceneId === gameData.entrySceneId)
    const isMobileLite = typeof document !== 'undefined' && document.documentElement.dataset.mobileMode === 'mobile-landscape'
    if (prevSceneId === gameData.entrySceneId && !prefersReducedMotion()) setLabExit(feelLevel() === 'gentle' || isMobileLite ? 'reveal' : 'dive')
  }
  /* רשת ביטחון: האנימציה לא חייבת להסתיים (לשונית מוסתרת, ביטול). הסצנה כבר הוחלפה, ולכן אסור שהמעבדה תישאר מעליה */
  useEffect(() => {
    if (!labExit) return
    const t = window.setTimeout(() => setLabExit(null), OPENING_STAGE.camera.diveMs + OPENING_STAGE.camera.revealMs + 1500)
    return () => window.clearTimeout(t)
  }, [labExit])
  /* נכסי ההולוגרמה: טעינה מראש, כדי שהחלפת הבעה לא תהבהב */
  const hasNarration = useMemo(() => lessonHasNarration(gameData), [gameData])
  useEffect(() => { for (const m of [labMoods.opening, labMoods.closed, labMoods.open]) new Image().src = holoStillFor(m, undefined, hasNarration) }, [labMoods, hasNarration])


  /* transitioning=true כל עוד מעבר (סריקה/חור-תולעת) פעיל. בזמן הזה הסצנה החדשה כבר הוחלפה במנוע, ופאנל הטקסט מוסתר.
     נגזר סינכרונית מהמפתח ולא נקבע ב-effect: בלי זה הפאנל הספיק להתרנדר רנדר אחד עם הטקסט החדש, סימן אותו
     כנקרא, וכפתור "המשך" הופיע לאורך כל המעבר ועוד לפני שהטקסט הוצג. */
  const [settledKey, setSettledKey] = useState(0)
  const transitioning = engine.transitionKey !== settledKey
  const transitionKeyRef = useRef(engine.transitionKey)
  useEffect(() => { transitionKeyRef.current = engine.transitionKey }, [engine.transitionKey])
  /* פעם אחת לכל מעבר: גם חור-התולעת וגם טיימר הדפדוף קוראים לזה */
  const settledRef = useRef(0)
  const onTransitionDone = useCallback(() => {
    if (settledRef.current === transitionKeyRef.current) return
    settledRef.current = transitionKeyRef.current
    setSettledKey(transitionKeyRef.current)
    setRevealTick((t) => t + 1)
  }, [])
  /* דפדוף בין עמודים: הטקסט החדש נכנס אחרי שהיוצא יצא (כ-110ms), ולא מחכה לסוף המעבר של התמונה.
     חור-התולעת (כניסה לשיעור וסיום) מדווח על הסיום שלו בעצמו. תנועה מופחתת: מיד */
  const pageTurn = planPageTurn({ wormhole: engine.transitionType === 'wormhole', reduced: prefersReducedMotion(), level: feelLevel() })
  /* כניסה מיידית: אין מעבר כניסה שידווח על הסיום שלו, ולכן הרצף של המסך הראשון מתחיל מיד.
     מעבר הכניסה הוא המפתח 1 וגם 2: המנוע מקדם את המפתח פעם אחת מיד כשהוא עולה (useGameEngine, scene_enter הראשון).
     הבדיקה הקודמת (=== 1) החזיקה רק ברינדור הראשון, ולכן חלקיקי הכניסה רצו בכל זאת, והטקסט הופיע שנייה מאוחר יותר */
  const skipEntrance = instantStart && engine.transitionKey <= 2
  useEffect(() => {
    if (!skipEntrance) return
    const t = window.setTimeout(onTransitionDone, 0)
    return () => window.clearTimeout(t)
  }, [skipEntrance, onTransitionDone, engine.transitionKey])
  useEffect(() => {
    if (engine.transitionType === 'wormhole') return
    const t = window.setTimeout(onTransitionDone, pageTextDelayMs(pageTurn))
    return () => window.clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engine.transitionKey])

  /* preload של קבצי הסאונד בכניסה למשחק (אין lag באירוע הראשון) */
  useEffect(() => { initSound() }, [])

  /* ── קריינות עברית (Gemini TTS) — רציפה בין כל הדפים מרגע שהודלקה, עד שמכבים ── */
  const narration = useNarration(curScene.audioUrl, {
    active: !engine.finished && !puzzleOpen && !transitioning && entered,
  })

  /* שלב הקריאה: אלמנטים "חיים" עוצרים בזמן קריאת טקסט */
  useEffect(() => { setReading(!puzzleOpen && !engine.finished) }, [puzzleOpen, engine.finished])
  useEffect(() => () => setReading(false), [])
  /* האתגר האחרון התחיל: מסך הסיכום קרוב, ומתחילים לטעון את הרקעים ואת ד"ר הולו שלו */
  const lastChallengeOpen = puzzleOpen && !!scene.puzzle && [...gameData.scenes].reverse().find((s) => s.puzzle)?.id === scene.id
  useEffect(() => { if (lastChallengeOpen) { preloadSummary([labMoods.closed, labMoods.open], [stageFor('closed'), stageFor('open')], hasNarration) } }, [lastChallengeOpen, labMoods, hasNarration])

  /* פתיחת שער: מפתח מסתובב, שער נפתח, וצליל */
  useEffect(() => { if (engine.unlockBubble) sounds.gate() }, [engine.unlockBubble])

  /* המקום בשיעור, כפי שנשמר להמשך: המצב של המנוע, ולבית של התלמיד גם מספר העמוד והתמונה שלו */
  const [pendingChoice, setPendingChoice] = useState<PendingChoice | undefined>(initialState?.pendingChoice)
  const revision = useRef(initialState?.revision ?? 0)
  const resumeState = (): ResumeState => ({
    pendingChoice: pendingChoice?.sceneId === sceneId ? pendingChoice : undefined,
    revision: ++revision.current, sceneTimes: engine.getSceneTimes(),
    currentSceneId: sceneId, inventory: engine.inventory, visitedScenes: engine.visitedScenes, crystals: crystalsFull,
    challengeResults: engine.challengeResults, telemetry: engine.exportTelemetry(),
    page: pageNumberOf(gameData.scenes, sceneId), imageUrl: scene.imageUrl ?? null, atOpening: sceneId === gameData.entrySceneId,
  })
  useEffect(() => {
    // Save immediately after resolving a challenge, even before Continue.
    // Only navigation should reset the animation and collection guards.
    if (!exitingRef.current && !engine.finished) saveResume?.(resumeState())
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sceneId, engine.challengeResults, engine.inventory])
  useEffect(() => {
    clearFx(true)
    live?.setScene(sceneId)
    advancingRef.current = false /* סצנה חדשה — מאפסים את נעילת המעבר-האוטומטי */
    setAdvancing(false)
    setContentVisible(true) /* סצנה חדשה מתחילה גלויה (לא באמצע fade של החלפת אתגר) */
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sceneId])
  /* במעבר למסך הסיום או ביציאה מהשיעור (unmount) — ניקוי מיידי של כל הקונפטי והקריסטלים */
  useEffect(() => { if (engine.finished) clearFx(false) }, [engine.finished])
  useEffect(() => () => clearFx(false), [])

  /* רצף ההופעה המדורג — מופעל מ-revealTick (בסיום המעבר): panel → (אחרי PANEL_MAT_MS) → typing.
     ההקלדה מדווחת onDone → buttons. ביקור חוזר/reduced-motion → מיד buttons.
     ה-timeout מנוקה ב-cleanup (מעבר סצנה לא משאיר טיימר). */
  useEffect(() => {
    setSkipSceneId(null)
    if (engine.transitionDir === 'back' || prefersReducedMotion()) { setRevealState({ tick: revealTick, phase: 'buttons' }); return }
    /* revealTick===0 = טעינה ראשונה — ממתינים לסיום מעבר הכניסה (wormhole) שיקדם את revealTick. */
    if (revealTick === 0) { setRevealState({ tick: 0, phase: 'scene' }); return }
    const hasText = !!(scene.narrative || scene.drHoloDialog)
    /* קופסת הטקסט מתחילה את ה-DigitalEntrance *מיד* עם עליית הסצנה (לא אחרי המתנה) */
    setRevealState({ tick: revealTick, phase: 'panel' })
    const timers = [
      window.setTimeout(() => setReveal(hasText ? 'typing' : 'buttons'), PANEL_MAT_MS), /* ואז הקלדה */
    ]
    return () => timers.forEach((t) => window.clearTimeout(t))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [revealTick])

  /* אין הקלדה, ולכן שלב 'typing' נגמר מיד. חישוב העמודים יכול להתעדכן רגע אחרי שהשלב התחיל (או לחזור מ-2 עמודים ל-1),
     ובלי זה הרצף היה נתקע ושכבת הדילוג הייתה נשארת מעל הכפתורים */
  useEffect(() => {
    if (reveal === 'typing' && lastPage) { setDoneSceneId(scene.id); setReveal('buttons') }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reveal, lastPage, scene.id])

  /* דילוג-בלחיצה: עוצר את הרצף ומציג הכול מיד (skipped→הטקסט מיידי, reveal→buttons) */
  const skipReveal = useCallback(() => { setSkipSceneId(scene.id); setReveal('buttons') }, [scene.id, setReveal])
  /* כשמדלגים / ביקור חוזר / reduced-motion — בלי אנימציית materialize (הכול מיד) */
  const skipped = skipSceneId === scene.id
  const stageInstant = skipped || engine.transitionDir === 'back' || prefersReducedMotion()

  /* סיום — שליחה מרוכזת אחת של סיכום האנליטיקה (רקעי, פעם אחת) */
  const completedRef = useRef(false)
  /* ההבטחה של השמירה: גבישי הכיתה נטענים אחריה, ו"שחקו שוב" מחכה לה כדי שהמשחק החדש יזוהה כחוזר */
  const [saved, setSaved] = useState<Promise<void> | null>(null)
  useEffect(() => {
    if (!engine.finished || completedRef.current) return
    completedRef.current = true
    const analytics = engine.getAnalytics()
    setSaved(Promise.resolve(onComplete?.(analytics, analytics.summary.correctChallenges, engine.crystalsFull, true)))
    if (visitorMode) trackFunnel('visitor_finish')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engine.finished])

  /* יציאה מההדמיה (כפתור X באמצע / "חזרה" במסך הסיום) → בית לפי רול (backPath).
     יציאה באמצע (לבקשת המשתמש): השיעור **לא נסגר**. המקום נשמר (pause: מקומית, ולתלמיד עם session גם בשרת), בבית של
     התלמיד הפורטל של השיעור אומר "המשך", והשיגור הבא מוביל ישר לעמוד הזה. (לצוות/מבקר אין session ואין מקום שמור.)
     האנליטיקה נשלחת פעם אחת, כשהשיעור נגמר באמת. */
  /* פונקציה רגילה (לא useCallback) כדי לתפוס את ה-engine העדכני בכל render — לא stale closure */
  function handleExit() {
    if (exitingRef.current) return
    clearFx(false)
    setFusionTier(null)
    let paused: Promise<void> = Promise.resolve()
    if (!completedRef.current) {
      completedRef.current = true
      paused = Promise.resolve(onPause?.(resumeState())).catch(() => undefined)
    }
    /* יעד מחושב טרי בזמן היציאה (לא ב-mount) — משקף את session הצוות החי: מורה/מנהל →
       התפריט הראשי שלהם (/creator), super_admin → /admin, תלמיד → /student. backPath הוא
       ברירת-מחדל אם אין session. */
    const target = homePathForRole() || backPath
    /* ממסך הפתיחה וממסך הסיכום, שהם כבר בספרייה: מעבר תזוזה אל מסך בחירת השיעורים (לתלמיד/מבקר),
       או מעבר סגירת-פורטל (leaveWith) למורה/מנהל וכגיבוי כשאין View Transitions — אף יציאה לא קופצת בחיתוך חד */
    const inLibrary = engine.finished || (scene.id === gameData.entrySceneId && !labExit)
    if (inLibrary) {
      if (swap(target, { dir: 'back' })) return
      exitingRef.current = true
      if (prefersReducedMotion() || feelLevel() === 'gentle') { navigate(target); return }
      leaveWith(() => navigate(target))
      return
    }
    /* מאמצע השיעור: לתלמיד/מבקר (יש פורטל ביעד) — יציאה דרך חור התולעת אל הפורטל.
       למורה/מנהל (חזרה לאולפן/ספרייה, בלי פורטל) — מעבר סגירת-פורטל (leaveWith). בתנועה מופחתת/עדינה: ניווט רגיל */
    if (prefersReducedMotion() || feelLevel() === 'gentle') { navigate(target); return }
    exitingRef.current = true
    if (!hasPortal(target)) {
      leaveWith(() => navigate(target))
      return
    }
    setExiting(true)
    const covered = new Promise<void>((resolve) => { window.setTimeout(resolve, EXIT_COVERED_MS) })
    const limit = new Promise<void>((resolve) => { window.setTimeout(resolve, EXIT_MAX_MS) })
    /* מחכים גם לשמירת המקום בשרת, כדי שמסך הבחירה יציג "המשך" בעמוד הנכון (לא יותר מהתקרה) */
    void Promise.race([Promise.all([warmPortalScreen(target).catch(() => undefined), covered, paused]), limit]).then(() => { armPortalExit(questId); navigate(target) })
  }

  /* preload כל תמונות הסצנות והחפצים בכניסה למשחק —
     כך המעבר (point cloud) לעולם לא חושף רקע ריק */
  useEffect(() => {
    if (preloadedRef.current) return
    preloadedRef.current = true
    for (const s of gameData.scenes) {
      /* הפתיחה והסיכום במעבדה הקבועה: התמונות הישנות שלהם נשארות במסד, אבל לא נטענות */
      if (s.imageUrl && (s.id !== gameData.entrySceneId || s.puzzle)) new Image().src = s.imageUrl
      if (s.collectableItem?.imageUrl) new Image().src = s.collectableItem.imageUrl
    }
  }, [gameData])

  /* מסך הסיום: סצנת הסיום לפי מצב הסיפור */
  if (engine.finished) {
    return (
      <EndScreen
        gameData={gameData}
        questId={questId}
        questTitle={questTitle}
        results={engine.challengeResults}
        gemPoints={engine.gemPoints}
        gemPossible={engine.gemPossible}
        hasSession={hasSession}
        saved={saved}
        onPlayAgain={() => onPlayAgain?.(saved)}
        onHome={handleExit}
        secondaryAction={visitorMode ? (
          <button
            type="button"
            className="holo-button"
            style={{ padding: '0.55rem 1.4rem' }}
            onClick={() => {
              trackFunnel('cta_whatsapp')
              const url = window.location.href
              const text = `🎮 "${questTitle}" — שיעור למידה אינטראקטיבי ב-HoloAcademy. שחקו:\n${url}`
              navigator.clipboard?.writeText(url).catch(() => {})
              window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank', 'noopener')
            }}
          >
            שתפו בוואטסאפ 💬
          </button>
        ) : undefined}
        footer={visitorMode ? (
          /* פוטר המרה למבקרים — הרגע חוו את ה-wow; זו נקודת ההצטרפות הטבעית של מורה */
          <div className="text-start" style={{ padding: '14px 16px', borderRadius: 12, background: 'var(--color-human-tint)', border: '2px solid var(--color-human-deep)', color: 'var(--color-ink)', width: '100%' }}>
            <div style={{ fontWeight: 800, fontSize: '0.86rem', color: 'var(--color-human-deep)' }}>מורים — דמיינו הרפתקה כזו על חומר הלימוד שלכם 🚀</div>
            <div style={{ fontSize: '0.76rem', marginTop: 4, lineHeight: 1.55 }}>
              מתארים את חומר הלימוד במשפט-שניים, וד״ר הולו יוצר שיעור שלם — סצנות, אתגרים ותמונות — תוך דקות.
            </div>
            <div style={{ display: 'flex', justifyContent: 'center', marginTop: 10 }}>
              <button className="holo-button" style={{ fontSize: '0.82rem' }} onClick={() => { trackFunnel('cta_create'); navigate('/creator') }}>
                צרו שיעור משלכם — חינם ✨
              </button>
            </div>
          </div>
        ) : undefined}
      />
    )
  }

  /* אותו אתגר, שני מקומות אפשריים: פאנל (תשובת טקסט/בחירה) או במה (מניפולציה).
     ראו stageRouting.ts — הניתוב לפי סוג האינטראקציה, לא לפי סוג האתגר. */
  /* כלל אחד, בלי יוצא מן הכלל: **כל** אתגר מופיע במרכז עמוד התמונה — בחירה
     מרובה, דילמה, גרירה, סידור, התאמה, פענוח. התלמיד לומד כלל מרחבי יחיד
     ("אתגרים קורים במרכז") במקום למפות סוג-אתגר למקום. */
  /* סצנה בלי טקסט — אין על מה לחכות; אחרת ממתינים לסיום ההקלדה של **הסצנה הזו** */
  const textDone = !(scene.narrative || scene.drHoloDialog) || doneSceneId === scene.id
  const onStage = puzzleOpen && !!scene.puzzle
  /* הפתיחה מתרחשת במעבדה הקבועה */
  const inLab = scene.id === gameData.entrySceneId
  const labLayout = inLab || labExit === 'dive'
  /* האתגר האחרון בשיעור: סצנת השיא (בלי המשך ובלי בחירות), או מבחן הסיכום, או האתגר האחרון במערך */
  const lastPuzzleScene = [...gameData.scenes].reverse().find((s) => s.puzzle)
  const isFinalChallenge = !!scene.puzzle && (scene.puzzle.type === 'finalQuiz' || scene.id === lastPuzzleScene?.id)

  const puzzleEl = (placement: Placement) => (
    <PuzzleModal
      placement={placement}
        puzzle={scene.puzzle!}
        imageUrl={scene.imageUrl}
        pendingChoice={pendingChoice}
        onFirstMiss={optionId => {
          const miss = { sceneId, optionId, version: choiceVersion(scene.puzzle!) }
          setPendingChoice(miss)
          if (!exitingRef.current) saveResume?.({ ...resumeState(), pendingChoice: miss })
        }}
        onSolve={(correct, score, points) => {
          setPendingChoice(undefined)
          engine.solvePuzzle(correct, score, points)
        }}
        onLivePoints={engine.setLivePoints}
        gemsPerPoint={engine.gemPossible > 0 ? GEM_TOTAL / engine.gemPossible : 1}
        isFinalChallenge={isFinalChallenge}
        sceneId={scene.id}
        presentationSeq={engine.getPresentationSeq()}
        onTelemetry={(rec) => {
          engine.recordPresentation(rec)
          /* "תצוגה חיה": סוף אתגר — ויתר/ה גובר; אחרת נכון רק אם כל השורות נכונות */
          if (live) {
            const rows = rec.answers
            const outcome = rows.some((a) => a.outcome === 'gave_up') ? 'gave_up' : rows.some((a) => a.outcome === 'timeout') ? 'timeout' : rows.length === 0 ? (rec.puzzleType === 'moralDilemma' ? 'correct' : 'closed') : rows.every((a) => a.outcome === 'correct') ? 'correct' : rows.some((a) => a.outcome === 'closed') ? 'closed' : 'wrong'
            live.challengeEnd(rec.sceneId, outcome)
          }
        }}
        onLiveProbe={live ? live.setProbe : undefined}
        onClose={() => fadeSwap(() => {
          setPuzzleOpen(false)
          requestAnimationFrame(() => puzzleTrigger.current?.focus({ preventScroll: true }))
        })}
        onContinue={() => {
          const hasItem = !!scene.collectableItem
          const hasChoices = !!scene.choices?.length
          const willAdvance = !hasItem && !hasChoices && !engine.gateLocked
          if (willAdvance) {
            const advanceNow = () => {
              setPuzzleOpen(false)
              engine.advance() /* מעבר סצנה */
            }
            /* הגעה ל-3 או 5 קריסטלים מלאים: ממתינים לסיום אנימציית ההישג לפני מעבר סצנה/סיום */
            const pendingTier: null | 3 | 5 =
              fusionTier ??
              (engine.crystalsFull >= 5 && !fusion5FiredRef.current
                ? 5
                : engine.crystalsFull >= 3 && !fusion3FiredRef.current
                  ? 3
                  : null)
            if (pendingTier && !prefersReducedMotion() && feelLevel() !== 'gentle') {
              pendingAdvanceRef.current = advanceNow
              if (!fusionTier) triggerFusion(pendingTier)
              window.setTimeout(() => {
                const p = pendingAdvanceRef.current
                if (p) { pendingAdvanceRef.current = null; setFusionTier(null); p() }
              }, 5000)
            } else {
              advanceNow()
            }
          } else fadeSwap(() => setPuzzleOpen(false)) /* חזרה לטקסט באותה סצנה — fade */
        }}
        /* אתגר שמסתיים במפתח: כפתור איסוף ישיר במקום "המשך" — אוסף וסוגר, והסצנה
           ממשיכה לפעולה הבאה (בחירות/המשך) */
        onCollect={engine.canCollect ? collectAndAdvance : undefined}
        collectLabel={scene.collectableItem ? `${scene.collectableItem.icon} אספו את ${scene.collectableItem.name}` : undefined}
      />
  )

  /* כפתורי הבחירה (מבנה Hub) — משותפים לאזור הפעולות (בחירה יחידה) ולבמה (2+ בחירות) */
  const choiceButtons = (scene.choices ?? []).map((c) => {
    const locked =
      !!c.requiredItemIds?.length &&
      c.requiredItemIds.some((id) => !engine.inventory.some((i) => i.id === id))
    return (
      <button
        key={c.id}
        className={`holo-button ${locked && engine.shakeGate ? 'gate-shake' : ''} ${engine.gateGlow ? 'gate-glow' : ''}`}
        style={{
          padding: '0.8rem 1.5rem',
          opacity: locked ? 0.75 : 1,
        }}
        onClick={() => engine.chooseChoice(c)}
      >
        {locked ? '🔒 ' : ''}
        {c.text}
      </button>
    )
  })
  /* 2+ בחירות ניווט: מופיעות במרכז עמוד התמונה (כמו אתגרים) רק אחרי העמוד האחרון של הטקסט */
  const choicesOnStage =
    (scene.choices?.length ?? 0) > 1 && lastPage && textDone && reveal === 'buttons' && !advancing && !puzzleOpen &&
    (!scene.puzzle || engine.puzzleSolved) && !engine.canCollect

  return (
    <div className="min-h-dvh holo-scene-root flex flex-col">
      {/* מסך הטעינה נשאר מעל הסצנה עד הפריים הלבן המלא — ראו entered למעלה */}
      {/* בשיגור להמשך שיעור: במקום מסך הטעינה, התמונה של העמוד ממלאת את המסך, כמו בסוף הצלילה לפורטל שלפני הניווט */}
      {!entered && (resumeDive && scene.imageUrl ? <ResumeCover src={scene.imageUrl} /> : <LoadingQuest overlay />)}
      <StreakBadge />
      <style>{`
        @keyframes gate-shake {
          0%, 100% { transform: translateX(0); }
          25% { transform: translateX(-8px); }
          50% { transform: translateX(8px); }
          75% { transform: translateX(-6px); }
        }
        .gate-shake { animation: gate-shake 0.45s ease; }
        /* השער נפתח: טבעת שטוחה מופיעה פעם אחת סביב הכפתור (בלי זוהר) */
        @keyframes gate-open-glow {
          0%, 100% { outline: 0px solid var(--color-human); outline-offset: 2px; }
          50% { outline: 6px solid var(--color-human); outline-offset: 2px; }
        }
        .gate-glow { animation: gate-open-glow 0.8s ease; }
        /* יציאה מאמצע שיעור: המסך מתכסה בשיא החלקיקים ונשאר מכוסה עד שמסך הבחירה עולה (עם כיסוי משלו) */
        @keyframes holo-exit-cover { from { opacity: 0; } to { opacity: 1; } }
        .holo-exit-cover { position: fixed; inset: 0; z-index: 82; pointer-events: none; background: var(--color-machine-bg); animation: holo-exit-cover 80ms linear .72s both; }
        @keyframes scene-fade { from { opacity: 0; } to { opacity: 1; } }
        .scene-fade { animation: scene-fade 0.5s ease; }
        /* Ken Burns — סחיפת זום איטית על תמונת הסצנה החיה: התמונה "נושמת" בין המעברים
           במקום לקפוא. הלוך-ושוב אינסופי; הכיוון מתחלף פר-סצנה (alternate/alternate-reverse). */
        @keyframes holo-kenburns {
          from { transform: scale(1) translate(0, 0); }
          to   { transform: scale(1.07) translate(-1.6%, -1.1%); }
        }
      `}</style>

      {/* אזור הסצנה — רקע הממשק, ועליו עמוד הטקסט ועמוד התמונה */}
      <div
        className="scene-fade flex-1 flex flex-col relative"
        style={{
          zIndex: 1,
          /* מקצה לקצה: הדף והתמונה מתחילים בדיוק מתחת לפס העליון (גובהו הנמדד, TopHUD → --hud-h) ונגמרים בתחתית המסך */
          paddingTop: 'var(--hud-h, 4rem)',
          background: 'var(--page-background)',
        }}
      >
        {/* התמונה עברה אל **עמוד התמונה** (מלבן סגור בתוך הפס) — היא לא
            גולשת יותר מאחורי עמוד הטקסט. ראו .holo-image-page. */}
        {/* פס התוכן: פאנל צדדי קבוע + במה מרכזית. שניהם שכבות **מעל** תמונת הרקע
            (שממלאת inset:0), ולכן הרקע נשאר full-bleed ואינו מתכווץ. */}
        <div
          className={`holo-scene-band z-10 ${labLayout ? 'holo-scene-band--lab' : ''}`}
          data-stage-active={onStage || choicesOnStage ? '' : undefined}
          style={{
            opacity: eyeMode ? 0 : 1,
            pointerEvents: eyeMode ? 'none' : 'auto',
            transition: 'opacity 0.45s ease',
          }}
        >
        {/* הפאנל — תמיד באותו צד (התחלה ב-RTL). מתעמעם כשהבמה פעילה כדי שהתלמיד
            ירגיש שהסיפור מושהה, ולא שהוא עבר למסך אחר. */}
        <div
          key={scene.id}
          className="holo-side-panel"
          style={{
            visibility: labExit === 'dive' ? 'hidden' : undefined,
            opacity: onStage ? 0.8 : 1,
            filter: onStage ? 'saturate(.85)' : 'none',
            transition: 'opacity .35s ease, filter .35s ease, flex-basis .35s ease',
            ['--actions-rows' as string]: actionRows,
          }}
        >
          {/* כותרת הקראה קולית בראש תיבת הטקסט — מופיעה רק בשיעורים עם קריינות */}
          {scene.audioUrl && (
            <NarrationHeader enabled={narration.enabled} playing={narration.playing} onToggle={narration.toggle} />
          )}

          {/* כותרת הסצנה עברה לפס העליון (TopHUD) — אין כותרת מרחפת כפולה.
              אזור הטקסט: גובה קבוע, **בלי גלילה**; הטקסט מתחלק לעמודים (useScenePages). הוא נשאר גלוי
              גם כשאתגר פעיל — התלמיד יכול לחזור לקרוא את ההקשר. */}
          <div ref={textAreaRef} className="holo-text-area" data-page-turn={pageTurn} data-story-font={storyFont ? '' : undefined} style={{ opacity: contentVisible ? 1 : 0, transition: 'opacity 0.22s ease', ['--turn' as string]: engine.transitionDir === 'back' ? -1 : 1, ['--turn-out-ms' as string]: `${PAGE_TEXT_OUT_MS}ms`, ['--turn-in-ms' as string]: `${PAGE_TEXT_IN_MS}ms` }}>
          {/* העמוד היוצא: מחליק החוצה ונמוג. לא נבנה בלי מעבר (תנועה מופחתת, חור-תולעת) */}
          {turnText.out && pageTurn !== 'none' && (
            <div key={`out-${turnText.out.id}`} className="page-turn-out" data-page-out aria-hidden="true" onAnimationEnd={clearTurnOut}>
              <div className="holo-panel text-start"><SceneText page={turnText.out.page} start={false} /></div>
            </div>
          )}
          {reveal !== 'scene' && !transitioning && hasSceneText && (
            <div className={`relative ${pageTurn !== 'none' && !skipped ? 'page-turn-in' : ''}`} data-page-in>
            <div className="holo-panel text-start">
              {/* נרטיב הסצנה + בועת הדיבור של ד״ר הולו עם הכיתוב "ד״ר הולו" בראשה */}
              <SceneText
                key={pageKey}
                page={shownPage}
                /* הכפתורים מופיעים אחרי שהקופסה נכנסה (שלב 'typing') */
                start={reveal === 'typing' || reveal === 'buttons'}
                onDone={() => {
                  setDonePageKey(pageKey)
                  if (lastPage) { setDoneSceneId(scene.id); setReveal('buttons') }
                }}
                /* לחיצה שנייה: עמוד ביניים ← העמוד הבא; עמוד אחרון ← המשך לסצנה הבאה, רק כשהפעולה הזמינה היא
                   "המשך" לינארי (אותו תנאי בדיוק של כפתור המשך/סיום — אין שינוי בלוגיקת המשחק) */
                onAdvance={
                  !lastPage
                    ? goNextPage
                    : (!scene.puzzle || engine.puzzleSolved) && !engine.canCollect && !scene.choices?.length && !engine.gateLocked
                      ? engine.advance
                      : undefined
                }
              />
            </div>
            </div>
          )}
          {/* הודעות מערכת — מרחפות מעל תחתית אזור הטקסט (לא משנות את הפריסה) */}
          {engine.message && (
            <div
              className="holo-panel mx-auto"
              style={{ position: 'absolute', insetInline: '0.4rem', bottom: '0.3rem', zIndex: 3, padding: '0.5rem 0.9rem', borderRadius: 12, border: '2px solid var(--color-human-deep)', background: 'var(--color-human-tint)', color: 'var(--color-human-deep)' }}
            >
              {engine.message}
            </div>
          )}
          </div>

          {/* אזור הפעולות — גובה שמור (לפי מספר הכפתורים המרבי בסצנה) בתחתית החלון, כך שתיבת הטקסט שמעליו
              לא משנה גודל כשהם מופיעים. עמוד ביניים: "המשך ›" + "1/2". אחרי העמוד האחרון: כפתורי הסצנה.
              שער כפול: גם הטקסט הושלם **וגם** רצף החשיפה הגיע לשלב הכפתורים — כך שום נתיב לא מציג כפתור
              לפני שהטקסט נגמר בפועל. */}
          <div ref={actionsRef} className="holo-panel-actions" style={{ opacity: contentVisible ? 1 : 0, transition: 'opacity 0.22s ease' }}>
          {pages.length > 1 && (
            <span className="holo-page-indicator" data-page-indicator aria-label={BOOK_TEXT.part(pageIdx + 1, pages.length)}>
              {pageIdx + 1}/{pages.length}
            </span>
          )}
          {!lastPage && pageDone && !advancing && (
            <DigitalEntrance key={`pg-${pageKey}`} instant={stageInstant} delay={0.05} className="flex flex-col items-center gap-3">
              <button className="holo-button text-lg" style={{ padding: '0.8rem 2rem' }} onClick={goNextPage} data-next-page>
                המשך ›
              </button>
            </DigitalEntrance>
          )}
          {lastPage && textDone && reveal === 'buttons' && !advancing && (
          <DigitalEntrance
            key={reveal === 'buttons' ? 'btns-in' : 'btns-wait'}
            instant={stageInstant || reveal !== 'buttons'}
            delay={0.05}
            className="flex flex-col items-center gap-3 w-full"
          >
            {scene.puzzle && !engine.puzzleSolved && (
              <button className="holo-button text-lg" style={{ padding: '0.8rem 2rem' }} ref={puzzleTrigger} onClick={openPuzzle}>
                {scene.puzzle.type === 'finalQuiz' ? 'התחילו את מבחן הסיכום' : 'פתרו את האתגר'}
              </button>
            )}

            {engine.canCollect && (
              <button
                className="holo-button text-lg"
                style={{ padding: '0.8rem 2rem' }}
                onClick={collectAndAdvance}
              >
                {scene.collectableItem!.icon} אספו את {scene.collectableItem!.name}
              </button>
            )}

            {(!scene.puzzle || engine.puzzleSolved) && !engine.canCollect && (
              scene.choices?.length ? (
                /* בחירת ניווט יחידה — כפתור באזור הפעולות. 2+ בחירות מוצגות על הבמה (ראו choicesOnStage):
                   רשימה אנכית של בחירות לא נכנסת בגובה אזור הפעולות, והגדלתו הייתה גוזלת את גובה הטקסט */
                scene.choices.length === 1 ? <div className="flex flex-col gap-3 w-full max-w-md">{choiceButtons}</div> : null
              ) : engine.gateLocked ? (
                /* שער נעול לינארי — אין כפתור; הלחיצה על החפץ ב-HUD היא הפעולה */
                <div
                  className={`holo-panel ${engine.shakeGate ? 'gate-shake' : ''} ${engine.gateGlow ? 'gate-glow' : ''}`}
                  style={{ padding: '0.8rem 2rem', borderRadius: 12, border: '2px solid var(--color-human-deep)', background: 'var(--color-human-tint)', color: 'var(--color-human-deep)' }}
                >
                  🔒 השער נעול — השתמשו בחפץ מהתיק
                </div>
              ) : (
                <button
                  className={`holo-button text-lg ${engine.shakeGate ? 'gate-shake' : ''} ${engine.gateGlow ? 'gate-glow' : ''}`}
                  style={{ padding: '0.8rem 2.5rem' }}
                  onClick={() => engine.advance()}
                >
                  {isFinalScene ? 'סיום 🏁' : 'המשך ←'}
                </button>
              )
            )}
          </DigitalEntrance>
          )}
          </div>
        </div>
        {/* הבמה — אחרי הפאנל ב-DOM, כדי שב-RTL הפאנל יישאר תמיד בצד ההתחלה
            (ימין) והבמה במרכז/שמאל. סדר הפוך היה מקפיץ את הפאנל בין הצדדים
            לפי סוג האתגר — בדיוק מה שהעקביות המרחבית באה למנוע. */}
        {/* ── עמוד התמונה: מלבן סגור ── התמונה ממלאת אותו ב-cover (חותכים אם צריך,
            בלי פסים ובלי עיוות), ו-overflow:hidden כולא גם אותה וגם את סחיפת ה-Ken
            Burns וגם את מעבר-הסצנה בתוך המלבן — כך עמוד הטקסט לא מושפע.
            העמוד לא נבנה מחדש בין סצנות: התמונה היוצאת וד"ר הולו נשארים על המסך לאורך המעבר.
            חור-התולעת (כניסה/יציאה) הוא רגע של המסך כולו ולכן מרונדר בשורש — ראו למטה. */}
        <div className="holo-image-page">
          <SceneImageStage
            sceneId={scene.id}
            src={inLab ? undefined : scene.imageUrl}
            trigger={engine.transitionKey}
            dir={engine.transitionDir}
            wormhole={engine.transitionType === 'wormhole'}
            dimmed={false}
            fromLab={fromLab}
            /* הטקסט לא מחכה לתמונה: הדפדוף של עמודת הטקסט מתוזמן כאן (pageTurn), והתמונה מסיימת את המעבר שלה בעמודה שלה */
            onComplete={noop}
          />

          {/* ד"ר הולו: עותק וירטואלי, ולכן תמיד הולוגרמה. נבנה מקווי סריקה בכניסה לשיעור, ומגיב לתשובות */}
          {(inLab || labExit) && (
            <LabStage
              state="opening"
              portalSrc={labPortalImages(gameData.scenes, gameData.entrySceneId).opening}
              mood={labMoods.opening}
              allowTalking={hasNarration}
              holoBuild={!instantStart}
              leaving={labExit ?? undefined}
              onDiveEnd={() => setLabExit('reveal')}
              onRevealEnd={() => setLabExit(null)}
              onPortalClick={() => actionsRef.current?.querySelector('button')?.click()}
              portalLabel="המשך"
            />
          )}

          {onStage && (
            <div key={`stage-${scene.id}`} className="holo-stage">
              <ChallengeErrorBoundary
                key={`err-${scene.id}`}
                onSkip={() => {
                  /* תקלה טכנית באתגר לא מענישה את התלמיד — מדלגים קדימה בצורה בטוחה */
                  engine.solvePuzzle(true, 1, 1)
                  const hasItem = !!scene.collectableItem
                  const hasChoices = !!scene.choices?.length
                  if (!hasItem && !hasChoices && !engine.gateLocked) {
                    setPuzzleOpen(false)
                    engine.advance()
                  } else {
                    fadeSwap(() => setPuzzleOpen(false))
                  }
                }}
              >
                {puzzleEl('stage')}
              </ChallengeErrorBoundary>
            </div>
          )}
          {choicesOnStage && (
            <div key={`choices-${scene.id}`} className="holo-stage" data-choices-stage>
              <div className="holo-panel text-center" style={{ width: '100%', maxWidth: '30rem' }}>
                <div className="holo-stage-instruction">לאן ממשיכים?</div>
                <div className="flex flex-col gap-3 mt-3">{choiceButtons}</div>
              </div>
            </div>
          )}
        </div>
        </div>{/* holo-scene-band */}

        {/* שכבת דילוג שקופה — קיימת רק בזמן הרצף (לא ב-'buttons' ולא אחרי שעמוד ביניים הוקלד), כך שאינה בולעת
            קליקים על הכפתורים אחרי שהופיעו ("המשך ›" כולל). לחיצה/טאץ' מקפיצים לסוף הרצף. */}
        {reveal !== 'buttons' && !puzzleOpen && !(pageDone && !lastPage) && (
          <div
            aria-hidden
            onPointerDown={skipReveal}
            style={{ position: 'absolute', inset: 0, zIndex: 20, cursor: 'pointer' }}
          />
        )}
      </div>

      {/* בועת פתיחת שער — unlockText, לחיצה מדלגת */}
      {engine.unlockBubble && (
        <div
          className="fixed inset-0 flex items-center justify-center p-6 cursor-pointer"
          style={{ background: 'var(--color-scrim)', zIndex: 48 }}
          onClick={() => engine.skipUnlock()}
        >
          <div className="holo-panel max-w-md w-full text-center">
            <GateUnlock />
            <p className="text-lg mt-2">{engine.unlockBubble}</p>
            <p className="text-xs mt-3" style={{ color: 'var(--color-muted)' }}>לחצו להמשך</p>
          </div>
        </div>
      )}

      {/* כפתור העין במשחק נמצא עכשיו בתוך ה-TopHUD (שורה כחולה עליונה) */}

      {/* מעבר סצנה: חור-תולעת חלקיקים בכניסה/יציאה מהשיעור (wormhole), סריקה בין תמונה לתמונה
          (SceneImageStage). בסיום כל אחד (onComplete) מתחיל הרצף המדורג (DigitalEntrance). */}
      {/* המעבר עבר אל תוך עמוד התמונה — ראו .holo-image-page */}

      {/* אנימציית הישג קריסטלים — ב-3 קריסטלים מלאים (היתוך) וב-5 קריסטלים מלאים (הישג שיא) */}
      {fusionTier && (
        <CrystalFusion
          key={`fusion-${fusionTier}`}
          count={fusionTier}
          onDone={() => {
            setFusionTier(null)
            const pend = pendingAdvanceRef.current
            pendingAdvanceRef.current = null
            pend?.()
          }}
        />
      )}

      {/* חור-התולעת — מלוא המסך (fixed), מעל שני העמודים וה-HUD */}
      {exiting && <><WormholeTransition trigger={1} /><div className="holo-exit-cover" aria-hidden="true" /></>}
      {engine.transitionType === 'wormhole' && !skipEntrance && (
        <WormholeTransition trigger={engine.transitionKey} onComplete={onTransitionDone} />
      )}

      <TopHUD
        title={scene.title}
        onExit={handleExit}
        studentName={studentName}
        /* ההתקדמות בשיעור: כמה סצנות שונות כבר נראו (כולל הנוכחית) מתוך כל סצנות השיעור. ערך נגזר בלבד */
        progress={{ current: new Set([...engine.visitedScenes, scene.id]).size, total: gameData.scenes.length }}
        /* "עמוד 3 מתוך 6": המקום של העמוד בספר (בקוד: scene). עמוד שלא נמצא במערך: בלי תווית */
        page={{ current: pageNumberOf(gameData.scenes, scene.id) ?? 0, total: gameData.scenes.length }}
        pageMarks={pageMarks(gameData.scenes, engine.visitedScenes, scene.id)}
        hudSlot={<>
          <GemBar value={engine.gemValue} onThirdGem={() => triggerFusion(3)} onFifthGem={() => triggerFusion(5)} />
          <ItemSlots inventory={engine.inventory} justCollected={engine.justCollected} onUseItem={engine.useItem} />
        </>}
      />

      {/* הפס התחתון בוטל: הגבישים עלו לרצועה העליונה (hudSlot). במצב רוחבי
          במובייל הגובה הוא המשאב הנדיר, ורצועה שנייה גזלה ~50px. */}
    </div>
  )
}
