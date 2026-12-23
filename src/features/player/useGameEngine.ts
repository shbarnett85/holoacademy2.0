import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { GEM_TOTAL, gemsValue, wholeGems } from '../../shared/lib/gemModel'
import type { AnalyticsSummary } from './sessionTracker'
import { challengeRecord, challengeSummary, restoreResults, visitSummary,
  type ChallengeRecord, type ChallengeResult, type SceneTime } from '../../shared/lib/sessionProgress'
import { analyzeReachability, findMissedStation, linearSuccessor } from '../../shared/lib/branchRules'
import { createVisitClock } from './visitClock'
export type { ChallengeResult } from '../../shared/lib/sessionProgress'
import {
  slideWordCount, GATE_EVENT_TYPES,
  type AnswerRecord, type MoralChoiceRecord, type GateEvent, type GateEventType, type PresentationRecord, type TelemetrySnapshot,
} from '../../shared/lib/answerTelemetry'

/* סוגי האירועים הנאספים מקומית (תואם enum event_type בשרת) */
type LocalEventType =
  | 'scene_enter' | 'scene_exit' | 'choice_made' | 'item_collected' | 'item_used'
  | 'item_used_wrong' | 'session_completed'

export interface EngineInitialState {
  pendingChoice?: import('./pendingChoice').PendingChoice
  currentSceneId: string
  inventory: CollectableItem[]
  visitedScenes: string[]
  /* תוצאות האתגרים שנצברו — משחזר את מילוי הקריסטלים (גם החלקי) ב-resume,
     ומסמן את האתגרים שכבר נוסו (אין ניסיון חוזר). הדמיות/שמירות ישנות בלי
     השדה — מתחילות ריק, כמו קודם. */
  challengeResults?: ChallengeResult[]
  sceneTimes?: SceneTime[]
  revision?: number
  /* טלמטריית תשובות שנאספה לפני ה-refresh (1B) */
  telemetry?: TelemetrySnapshot
}

export interface EngineOptions {
  initialState?: EngineInitialState
}

/* תוצאת getAnalytics — סיכום מעובד שנשלח פעם אחת בסיום */
export interface GameAnalytics {
  summary: Omit<AnalyticsSummary, 'crystalsEarned' | 'completed'>
  challenges: ChallengeRecord[]
  sceneTimes: SceneTime[]
  /* 1B — לכידת תשובות/שערים; נשלחים כמערכים נפרדים ב-complete */
  answers: AnswerRecord[]
  moralChoices: MoralChoiceRecord[]
  gateEvents: GateEvent[]
  /* שכבת המשחק: הנקודות שנצברו והמקסימום. לא מזינים כיול */
  gemPoints: number
  gemPossible: number
}

export interface CollectableItem {
  id: string
  name: string
  icon: string
  imageUrl?: string
}

export interface NavChoice {
  id: string
  text: string
  nextSceneId?: string | null
  requiredItemIds?: string[]
  unlockText?: string
}

/* שאלה בודדת במבחן הסיכום */
export interface QuizQuestion {
  question: string
  options: string[]
  correctIndex: number
  explanationCorrect?: string
  explanationIncorrect?: string
  /* רמז אחרי טעות ראשונה, בלי לגלות את התשובה */
  retryHint?: string
}

/* אתגר בסצנה — שדות משותפים + שדות ייעודיים לכל סוג */
export interface Puzzle {
  type?: string
  question: string
  /* multipleChoice / trueFalse */
  choices?: { id: string; text: string; isCorrect: boolean }[]
  points?: number
  explanationCorrect?: string
  explanationIncorrect?: string
  /* רמז אחרי טעות ראשונה, בלי לגלות את התשובה */
  retryHint?: string
  /* tileSwap — גודל הרשת (2/3/4); משתמש בתמונת הסצנה */
  gridSize?: number
  /* wordSearch — מילים מוסתרות בעברית */
  words?: string[]
  /* memory — זוגות להתאמה (מושג↔הגדרה) */
  pairs?: { a: string; b: string }[]
  /* wordCompletion — משפט עם ___ , התשובה/ות, ובנק מילים אופציונלי */
  sentence?: string
  answer?: string
  answers?: string[]
  wordBank?: string[]
  /* hangman — answer (המילה לניחוש) + מספר טעויות מותר */
  maxWrong?: number
  /* moralDilemma — דילמה ערכית ללא תשובה נכונה; כל בחירה עם ההשלכה שלה */
  situation?: string
  moralChoices?: { text: string; consequence: string }[]
  /* רמת הקושי (1-10) שהוזרקה בעת היצירה — לחישוב פרמטרי תצוגה בקליינט */
  difficulty?: number
  /* sequenceOrder — סידור פריטים ברצף הנכון */
  items?: { id: string; text: string; imagePrompt?: string }[]
  correctOrder?: string[]
  orderType?: string
  /* finalQuiz — רצף שאלות סיכום */
  questions?: QuizQuestion[]
}

export interface GameScene {
  id: string
  title: string
  narrative?: string
  imageUrl?: string
  audioUrl?: string
  /* הבעת הפנים של ד"ר הולו בסצנה (לשימוש יצירת התמונה בלבד; לא מוצג לתלמיד) */
  drHoloExpression?: string
  drHoloDialog?: string
  puzzle?: Puzzle
  collectableItem?: CollectableItem
  choices?: NavChoice[]
  requiresItemId?: string | null
  unlockText?: string
  nextSceneId?: string | null
}

export interface EndingScene {
  title: string
  narrative: string
  drHoloDialog?: string
  /* מוסר השכל / משפט מסכם מעורר מחשבה — מוצג במסך הסיום הסגור (3 גבישים ומעלה) */
  takeaway?: string
  /* תמונת סיום ייעודית (שונה מסצנת הפתיחה) + הבעת הדוקטור התואמת לסוג הסיום */
  imagePrompt?: string
  imageUrl?: string
  audioUrl?: string
  drHoloExpression?: string
}

export interface GameData {
  scenes: GameScene[]
  entrySceneId: string
  endingGood?: EndingScene
  endingBad?: EndingScene
  /* מצבי הרוח של ד"ר הולו במסכי המעבדה (shared/lib/holoMoods). חסר בשיעורים קיימים */
  holoMoods?: unknown
  /* רמת קריאה (1-10) שמוזרקת בשרת (יצירה=קושי המורה; וריאציה=רמת התלמיד) — קובעת קצב הקלדה */
  readingScale?: number
}

export const TOTAL_CRYSTALS = GEM_TOTAL

/* מנוע המשחק — state ולוגיקת מעברים, חפצים ושערים */
export function useGameEngine(gameData: GameData, options?: EngineOptions) {
  const reachability = useMemo(() => analyzeReachability(gameData), [gameData])
  const init = options?.initialState
  const [clock] = useState(() => createVisitClock(init?.sceneTimes))
  const answersRef = useRef<AnswerRecord[]>(init?.telemetry?.answers ? [...init.telemetry.answers] : [])
  const moralRef = useRef<MoralChoiceRecord[]>(init?.telemetry?.moral ? [...init.telemetry.moral] : [])
  const gateRef = useRef<GateEvent[]>(init?.telemetry?.gate ? [...init.telemetry.gate] : [])
  const seqRef = useRef<Record<string, number>>({ ...(init?.telemetry?.seqs ?? {}) })
  const closeTsRef = useRef(0)
  const track = useCallback(
    (type: LocalEventType, sceneId?: string | null, payload: Record<string, unknown> = {}) => {
      const clientTs = Date.now()
      if (type === 'scene_enter' && sceneId) clock.enter(sceneId, clientTs)
      if ((GATE_EVENT_TYPES as readonly string[]).includes(type) && gateRef.current.length < 300) {
        gateRef.current.push({ type: type as GateEventType, sceneId: sceneId ?? null, payload: { ...payload }, clientTs })
      }
    },
    [clock],
  )

  const [currentSceneId, setCurrentSceneId] = useState(init && reachability.reachable.has(init.currentSceneId)
    ? init.currentSceneId : reachability.reachable.has(gameData.entrySceneId) ? gameData.entrySceneId : gameData.scenes[0].id)
  const [inventory, setInventory] = useState<CollectableItem[]>(init?.inventory ?? [])
  const [challengeResults, setChallengeResults] = useState<ChallengeResult[]>(() =>
    restoreResults(init?.challengeResults, gameData.scenes.filter(s => reachability.reachable.has(s.id))))
  /* נקודות מבחן הסיכום שכבר נצברו תוך כדי השאלות, לפני שהאתגר נסגר (כדי שהגביש יתמלא שאלה-שאלה) */
  const [livePoints, setLivePoints] = useState(0)
  const [visitedScenes, setVisitedScenes] = useState<string[]>(init?.visitedScenes ?? [gameData.entrySceneId])
  const [unlockedGates, setUnlockedGates] = useState<Set<string>>(new Set())
  /* אתגרים שכבר נוסו (פתרון או כישלון) — ב-resume משוחזרים מתוצאות האתגרים */
  const solvedPuzzles = useMemo(() => new Set(challengeResults.map(r => r.sceneId)), [challengeResults])
  /* ב-resume — סצנות שכבר נאסף מהן חפץ (לפי ה-inventory המשוחזר) מסומנות כנאספו */
  const [collectedScenes, setCollectedScenes] = useState<Set<string>>(() => {
    const s = new Set<string>()
    if (init?.inventory?.length) {
      for (const sc of gameData.scenes) {
        if (sc.collectableItem && init.inventory.some((i) => i.id === sc.collectableItem!.id)) s.add(sc.id)
      }
    }
    return s
  })
  const [message, setMessage] = useState<string | null>(null)
  const [shakeGate, setShakeGate] = useState(false)
  const [gateGlow, setGateGlow] = useState(false)
  /* מתחילים מ-1 + 'wormhole' → מעבר חור-תולעת *בכניסה להדמיה* (מהתפריט). מעברים פנימיים
     (כולל מהמעבדה/אליה) הם 'fade' = סריקה (SceneImageStage); חור-תולעת רק בגבול הדמיה↔תפריט (כניסה ויציאה). */
  const [transitionKey, setTransitionKey] = useState(1)
  const [transitionType, setTransitionType] = useState<'fade' | 'wormhole'>('wormhole')
  const [transitionDir, setTransitionDir] = useState<'forward' | 'back'>('forward')
  const [justCollected, setJustCollected] = useState<CollectableItem | null>(null)
  const [finished, setFinished] = useState(false)
  /* בועת פתיחת שער — unlockText מוצג ~2 שניות (או דילוג בלחיצה) ואז מעבר אוטומטי */
  const [unlockBubble, setUnlockBubble] = useState<string | null>(null)

  /* מחסנית סצנות-צומת — לחזרה אחרי שימוש שגוי בחפץ */
  const junctionStack = useRef<string[]>([])
  /* זמן פתיחת האתגר הנוכחי — לחישוב משך הפתרון */
  const puzzleStartRef = useRef<number | null>(null)
  /* session_completed נשלח פעם אחת בלבד */
  const completedOnceRef = useRef(false)
  /* סצנת ה-Hub האחרונה שביקרנו בה (סצנה עם 2+ בחירות ניווט) */
  const lastHubRef = useRef<string | null>(null)
  const unlockTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const wrongKeyTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const cancelReturn = useCallback(() => {
    if (wrongKeyTimer.current !== null) clearTimeout(wrongKeyTimer.current)
    wrongKeyTimer.current = null
  }, [])
  useEffect(() => () => {
    cancelReturn()
    if (unlockTimerRef.current !== null) clearTimeout(unlockTimerRef.current)
  }, [cancelReturn])

  const sceneById = useMemo(() => {
    const map = new Map<string, GameScene>()
    const { reachable, obtainableKeys, pages } = reachability
    const byId = new Map(pages.map(s => [s.id, s]))
    for (const s of pages) {
      const choices = s.choices?.flatMap(c => {
        if (c.nextSceneId && !reachable.has(c.nextSceneId)) return []
        const required = new Set(c.requiredItemIds ?? [])
        const targetKey = c.nextSceneId && byId.get(c.nextSceneId)?.requiresItemId
        if (targetKey) required.add(targetKey)
        if ([...required].some(k => !obtainableKeys.has(k))) return []
        return [{ ...c, requiredItemIds: [...required] }]
      })
      const nextSceneId = !s.choices?.length && s.nextSceneId && reachable.has(s.nextSceneId) ? s.nextSceneId : undefined
      map.set(s.id, { ...s, choices, nextSceneId })
    }
    return map
  }, [reachability])

  const scene = sceneById.get(currentSceneId) ?? gameData.scenes[0]
  const successor = linearSuccessor(reachability.pages, scene, visitedScenes)
  const nextScene = successor && reachability.reachable.has(successor.id) ? sceneById.get(successor.id) : undefined

  /* עדכון ה-Hub האחרון — סצנה עם 2+ בחירות ניווט *פתוחות* נחשבת צומת
     (סצנת מכשול עם בחירה נעולה + חזרה אינה צומת) */
  if ((scene.choices?.filter((c) => !(c.requiredItemIds?.length ?? 0)).length ?? 0) >= 2) {
    lastHubRef.current = scene.id
  }

  /* האם המעבר הבא חסום בשער נעול שטרם נפתח */
  // Without the key, Continue must offer a path back to the missing station.
  const gateLocked = !!nextScene?.requiresItemId && !unlockedGates.has(nextScene.id)
    && inventory.some(item => item.id === nextScene.requiresItemId)

  /* scene_enter לסצנה הראשונה (כניסה / resume) — פעם אחת. גם מנגן פורטל-כניסה
     (חור תולעת) — כניסה להדמיה היא מעבר "גדול", כמו היציאה (סיום). */
  const enteredOnceRef = useRef(false)
  useEffect(() => {
    if (enteredOnceRef.current) return
    enteredOnceRef.current = true
    track('scene_enter', currentSceneId, {})
    setTransitionType('wormhole')
    setTransitionKey((k) => k + 1)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const flashMessage = useCallback((text: string) => {
    setMessage(text)
    setTimeout(() => setMessage(null), 3000)
  }, [])

  const itemNameById = useCallback(
    (itemId: string): string => {
      for (const s of gameData.scenes) {
        if (s.collectableItem?.id === itemId) return s.collectableItem.name
      }
      return itemId
    },
    [gameData],
  )

  /* מעבר בפועל לסצנה — point cloud רגיל, או חור תולעת ביציאה מהמעבדה */
  const goToScene = useCallback(
    (sceneId: string) => {
      cancelReturn()
      junctionStack.current.push(currentSceneId)
      track('scene_exit', currentSceneId, {})
      /* כניסה/יציאה ממעבדת ד"ר הולו (סצנת הכניסה) = פורטל; שקופית→שקופית = wipe קל.
         כיוון ה-wipe מודע ל-RTL: קדימה (סצנה חדשה) = ימין←שמאל; חזרה (סצנה שכבר ביקרנו,
         כמו חזרה ל-Hub) = הפוך. */
      /* כל מעבר *בתוך* ההדמיה (כולל מהמעבדה/אליה) = סריקה ('fade'); חור-תולעת שמור
         לגבול הדמיה↔תפריט בלבד (כניסה במאתחל, יציאה ב-finishQuest). */
      setTransitionType('fade')
      setTransitionDir(visitedScenes.includes(sceneId) ? 'back' : 'forward')
      setTransitionKey((k) => k + 1)
      /* החלפת הסצנה מתבצעת *מיד* — PortalTransition מחזיק את תמונת היוצאת (prevImg ב-GameScreen)
         ומנפיש אותה בשלב היציאה, ואת הסצנה החדשה בשלב הכניסה; ה-overlay מכסה את ההחלפה. */
      setCurrentSceneId(sceneId)
      setVisitedScenes((v) => (v.includes(sceneId) ? v : [...v, sceneId]))
      track('scene_enter', sceneId, {})
    },
    [currentSceneId, gameData.entrySceneId, visitedScenes, track, cancelReturn],
  )

  /* סיום ההדמיה — חזרה למעבדה דרך חור תולעת */
  const finishQuest = useCallback(() => {
    if (completedOnceRef.current) return
    // אם פוספסה תחנה נגישה (כולל מפתח שניתן להשיג) — מחזירים לצומת המתאים.
    // תחנות מנותקות או מאחורי מפתח בלתי-נגיש לא חוסמות סיום (ומחוץ לחישוב הגבישים).
    const missed = findMissedStation(
      gameData,
      [...visitedScenes, currentSceneId, gameData.entrySceneId],
      inventory.map((i) => i.id),
      reachability.reachable,
    )
    if (missed) {
      flashMessage('נשארה תחנה בדרך לסיום — ' + missed.targetLabel)
      if (missed.sourceId !== currentSceneId) goToScene(missed.sourceId)
      return
    }
    completedOnceRef.current = true
    closeTsRef.current = Date.now()
    track('session_completed', currentSceneId, {})
    setTransitionType('wormhole')
    setTransitionKey((k) => k + 1)
    /* 830ms = אמצע הפלטו הלבן של ההבזק (delay 720 + כניסה 77 לתוך פלטו 77) —
       הסיכום מחליף את הסצנה כשהמסך כולו לבן, וההחלפה בלתי-נראית. */
    setTimeout(() => setFinished(true), 830)
  }, [track, currentSceneId, visitedScenes, inventory, reachability, gameData, flashMessage, goToScene])

  /* איסוף חפץ מהסצנה הנוכחית (לאחר חידה אם יש) */
  const collectCurrentItem = useCallback(() => {
    const item = scene.collectableItem
    if (!item || collectedScenes.has(scene.id)) return
    setCollectedScenes((prev) => new Set(prev).add(scene.id))
    setInventory((inv) => (inv.some((i) => i.id === item.id) ? inv : [...inv, item]))
    setJustCollected(item)
    track('item_collected', scene.id, { itemId: item.id })
    setTimeout(() => setJustCollected(null), 1200)
  }, [scene, collectedScenes, track])

  /* בחירת ניווט (מבנה Hub) — בחירה נעולה דורשת את כל החפצים ברשימה */
  const chooseChoice = useCallback(
    (choice: NavChoice) => {
      if (!choice.nextSceneId) {
        track('choice_made', currentSceneId, { choiceId: choice.id, blocked: false })
        finishQuest()
        return
      }
      const required = choice.requiredItemIds ?? []
      if (required.length > 0 && !unlockedGates.has(choice.id)) {
        /* בחירה נעולה — הפתיחה רק דרך לחיצה על החפץ ב-HUD */
        track('choice_made', currentSceneId, { choiceId: choice.id, blocked: true })
        const missing = required.filter((id) => !inventory.some((i) => i.id === id))
        if (missing.length && !scene.choices?.some(c =>
          c.nextSceneId && (c.requiredItemIds ?? []).every(k => inventory.some(i => i.id === k)))) {
          finishQuest()
          return
        }
        flashMessage(
          missing.length > 0
            ? `🔒 השער נעול! חסר לכם: ${missing.map(itemNameById).join(', ')}`
            : '🔒 השער נעול — לחצו על החפץ המתאים בתיק למטה',
        )
        setShakeGate(true)
        setTimeout(() => setShakeGate(false), 500)
        return
      }
      track('choice_made', currentSceneId, { choiceId: choice.id, blocked: false })
      /* בחירת סיום: שער נעול שמוביל חזרה למעבדה = סיום ההרפתקה */
      if (choice.nextSceneId === gameData.entrySceneId && required.length > 0) {
        finishQuest()
      } else {
        goToScene(choice.nextSceneId)
      }
    },
    [scene.choices, inventory, unlockedGates, flashMessage, itemNameById, goToScene, finishQuest, gameData.entrySceneId, track, currentSceneId],
  )

  /* ניסיון התקדמות לסצנה הבאה */
  const advance = useCallback(() => {
    if (!nextScene) {
      finishQuest()
      return
    }
    if (nextScene.requiresItemId && !unlockedGates.has(nextScene.id) &&
        !inventory.some(i => i.id === nextScene.requiresItemId)) {
      finishQuest()
      return
    }
    if (gateLocked && nextScene) {
      const requiredId = nextScene.requiresItemId!
      flashMessage(`🔒 השער נעול — לחצו על ${itemNameById(requiredId)} בתיק כדי לפתוח`)
      setShakeGate(true)
      setTimeout(() => setShakeGate(false), 500)
      return
    }
    goToScene(nextScene.id)
  }, [gateLocked, nextScene, inventory, unlockedGates, flashMessage, itemNameById, goToScene, finishQuest])

  /* אישור פתיחת השער — נקרא אוטומטית אחרי הבועה או בדילוג */
  const confirmUnlock = useCallback(
    (gateId: string, targetSceneId: string) => {
      if (unlockTimerRef.current) {
        clearTimeout(unlockTimerRef.current)
        unlockTimerRef.current = null
      }
      setUnlockBubble(null)
      setUnlockedGates((prev) => new Set(prev).add(gateId))
      setGateGlow(false)
      /* אם השער מוביל חזרה למעבדה (entrySceneId) — זה סיום ההרפתקה */
      if (targetSceneId === gameData.entrySceneId) {
        finishQuest()
      } else {
        goToScene(targetSceneId)
      }
    },
    [goToScene, finishQuest, gameData.entrySceneId],
  )

  /* פרטי הפתיחה הממתינה — לדילוג בלחיצה על הבועה */
  const pendingUnlockRef = useRef<{ gateId: string; targetSceneId: string } | null>(null)

  const skipUnlock = useCallback(() => {
    const pending = pendingUnlockRef.current
    if (pending) {
      pendingUnlockRef.current = null
      confirmUnlock(pending.gateId, pending.targetSceneId)
    }
  }, [confirmUnlock])

  /*
   * שימוש בחפץ מה-HUD — הלחיצה היא הפעולה עצמה, ללא שלב ביניים:
   * נכון  → בועת unlockText (~2 שניות / דילוג) → מעבר אוטומטי
   * שגוי  → הודעת כישלון + shake → חזרה אוטומטית ל-Hub האחרון
   * אין שער → רק שם החפץ, ללא עונש
   */
  const useItem = useCallback(
    (itemId: string) => {
      /* אבטחה — מוודאים שהחפץ באמת ב-inventory */
      const item = inventory.find((i) => i.id === itemId)
      if (!item) return
      if (unlockBubble || (scene.puzzle && !solvedPuzzles.has(scene.id))) return
      cancelReturn()

      /* איתור השער הנעול בסצנה: לינארי (nextScene) או בחירת Hub נעולה */
      let gateId: string | null = null
      let targetSceneId: string | null = null
      let requiredIds: string[] = []
      let unlockText: string | undefined

      if (nextScene?.requiresItemId && !unlockedGates.has(nextScene.id)) {
        gateId = nextScene.id
        targetSceneId = nextScene.id
        requiredIds = [nextScene.requiresItemId]
        unlockText = nextScene.unlockText
      } else {
        const locks = scene.choices?.filter(c => c.requiredItemIds?.length && !unlockedGates.has(c.id))
        const lockedChoice = locks?.find(c => c.requiredItemIds?.includes(itemId)) ?? locks?.[0]
        if (lockedChoice?.nextSceneId) {
          gateId = lockedChoice.id
          targetSceneId = lockedChoice.nextSceneId
          requiredIds = lockedChoice.requiredItemIds!
          unlockText = lockedChoice.unlockText
        }
      }

      /* אין שער נעול — רק הצגת שם החפץ */
      if (!gateId || !targetSceneId) {
        flashMessage(`${item.icon} ${item.name}`)
        return
      }

      if (requiredIds.includes(itemId)) {
        /* החפץ נדרש לשער — בדיקה שכל שאר המפתחות כבר נאספו */
        const missing = requiredIds.filter(
          (id) => id !== itemId && !inventory.some((i) => i.id === id),
        )
        if (missing.length > 0) {
          flashMessage(`${item.icon} מתאים! אבל עדיין חסר: ${missing.map(itemNameById).join(', ')}`)
          setShakeGate(true)
          setTimeout(() => setShakeGate(false), 500)
          return
        }
        /* פתיחה: בועת unlockText → מעבר אוטומטי */
        setMessage(null)
        setShakeGate(false)
        track('item_used', currentSceneId, { itemId, sceneId: gateId })
        const text = unlockText ?? `${item.name} פתח את השער!`
        setGateGlow(true)
        setUnlockBubble(text)
        pendingUnlockRef.current = { gateId, targetSceneId }
        unlockTimerRef.current = setTimeout(() => {
          pendingUnlockRef.current = null
          confirmUnlock(gateId!, targetSceneId!)
        }, 2000)
      } else {
        /* חפץ שגוי — כישלון + חזרה אוטומטית ל-Hub האחרון */
        track('item_used_wrong', currentSceneId, { itemId, sceneId: gateId })
        flashMessage(`${item.icon} ${item.name} לא עוזר כאן… אולי משהו אחר?`)
        setShakeGate(true)
        setTimeout(() => setShakeGate(false), 500)
        // After restoring on a gate the last-hub ref may be empty.
        const backTo = scene.choices?.find(c => !c.requiredItemIds?.length)?.nextSceneId ?? lastHubRef.current
        if (backTo && backTo !== currentSceneId) {
          wrongKeyTimer.current = setTimeout(() => goToScene(backTo), 1500)
        }
      }
    },
    [
      inventory, unlockBubble, nextScene, unlockedGates, scene, currentSceneId, solvedPuzzles, cancelReturn,
      flashMessage, itemNameById, goToScene, confirmUnlock, track,
    ],
  )

  /* סיום אתגר. correct ו-score הם לפי הניסיון הראשון בלבד — זה מה שנכנס לאנליטיקה ולכיול.
     gemPoints היא שכבת המשחק (כולל הצלחה בניסיון שני), ונספרת רק לגבישים.
     score אופציונלי לאתגרים עם ציון חלקי (מבחן סיכום); ברירת מחדל בינארית. */
  const solvePuzzle = useCallback(
    (correct: boolean, score?: number, gemPoints?: number) => {
      if (!scene.puzzle || solvedPuzzles.has(scene.id)) return
      const finalScore = score ?? (correct ? 1 : 0)
      const solveTimeMs = puzzleStartRef.current === null ? null : clock.tick(Date.now()) - puzzleStartRef.current
      const result: ChallengeResult = {
        sceneId: scene.id, sceneTitle: scene.title, correct, score: finalScore, gemPoints: gemPoints ?? finalScore,
        puzzleType: scene.puzzle.type ?? 'multipleChoice', difficulty: scene.puzzle.difficulty ?? null, solveTimeMs,
      }
      setChallengeResults(prev => prev.some(r => r.sceneId === scene.id) ? prev : [...prev, result])
      setLivePoints(0)
      puzzleStartRef.current = null
    },
    [scene, solvedPuzzles, clock],
  )

  /* תיעוד תחילת ניסיון פתרון — נקרא בעת פתיחת מודאל האתגר */
  const trackPuzzleAttempt = useCallback(() => {
    if (!scene.puzzle) return
    seqRef.current[scene.id] = (seqRef.current[scene.id] ?? 0) + 1 /* הצגה חדשה של האתגר (טלמטריה) */
    puzzleStartRef.current = clock.tick(Date.now())
  }, [scene, clock])

  /* ── טלמטריית תשובות (1B): API קטן, כולו best-effort ── */
  const getPresentationSeq = useCallback(() => seqRef.current[scene.id] ?? 1, [scene.id])
  const recordPresentation = useCallback((rec: PresentationRecord) => {
    try {
      for (const a of rec.answers) {
        if (answersRef.current.length >= 400) break
        if (!answersRef.current.some((x) => x.localId === a.localId)) answersRef.current.push(a)
      }
      if (rec.moral && moralRef.current.length < 40) moralRef.current.push(rec.moral)
    } catch { /* טלמטריה לא חוסמת */ }
  }, [])
  const exportTelemetry = useCallback((): TelemetrySnapshot => ({
    answers: answersRef.current, moral: moralRef.current, gate: gateRef.current, seqs: seqRef.current,
  }), [])
  const setReadingPage = useCallback((index: number) => {
    if (!closeTsRef.current) clock.setPage(index, Date.now())
  }, [clock])
  useEffect(() => {
    const onVis = () => {
      if (!closeTsRef.current) clock.visibility(document.visibilityState === 'hidden', Date.now())
    }
    onVis()
    document.addEventListener('visibilitychange', onVis)
    return () => document.removeEventListener('visibilitychange', onVis)
  }, [clock])
  const getSceneTimes = useCallback((): SceneTime[] =>
    clock.snapshot(closeTsRef.current || Date.now()).map(v => {
      const scene = sceneById.get(v.sceneId)
      return { ...v, wordCount: scene ? slideWordCount(scene) : 0 }
    }), [clock, sceneById])

  /* ── הגבישים: כל אתגר נגיש שווה נקודה אחת לכל היותר; הגבישים = נקודות ÷ נקודות אפשריות × 5 (shared/lib/gemModel) ── */
  const gemPossible = useMemo(
    () => gameData.scenes.filter((s) => s.puzzle && reachability.reachable.has(s.id)).length,
    [gameData, reachability],
  )
  const gemPoints = challengeResults.reduce((a, r) => a + (r.gemPoints ?? r.score), 0)
  const totalChallenges = gemPossible
  /* מספר הגבישים כמספר רציף 0..5 — למילוי השקעים */
  const gemValue = gemsValue(gemPoints + livePoints, gemPossible)
  /* גבישים שלמים של המשחק (בלי נקודות ביניים): מה שקובע את סוף הסיפור ומה שנשמר */
  const crystalsFull = wholeGems(gemPoints, gemPossible)

  /* The same completed results drive the end screen and calibration, even
     when the student played the first part in another browser. */
  const getAnalytics = useCallback((): GameAnalytics => {
    const challenges = challengeResults.map(challengeRecord)
    const sceneTimes = getSceneTimes()
    return {
      summary: { ...challengeSummary(challenges), ...visitSummary(sceneTimes), scenesVisited: visitedScenes.length },
      challenges,
      sceneTimes,
      answers: answersRef.current,
      moralChoices: moralRef.current,
      gateEvents: gateRef.current,
      gemPoints,
      gemPossible,
    }
  }, [visitedScenes, getSceneTimes, challengeResults, gemPoints, gemPossible])

  const puzzleSolved = solvedPuzzles.has(scene.id)
  /* חפץ ללא חידה נאסף אוטומטית; עם חידה — רק אחרי פתרון */
  const canCollect = !!scene.collectableItem && !collectedScenes.has(scene.id) && (!scene.puzzle || puzzleSolved)

  return {
    scene,
    inventory,
    challengeResults,
    totalChallenges,
    gemValue,
    gemPoints,
    gemPossible,
    crystalsFull,
    setLivePoints,
    visitedScenes,
    message,
    shakeGate,
    gateGlow,
    transitionKey,
    transitionType,
    transitionDir,
    justCollected,
    finished,
    gateLocked,
    isLinearEnd: !nextScene && !scene.choices?.length,
    puzzleSolved,
    canCollect,
    unlockBubble,
    advance,
    chooseChoice,
    useItem,
    skipUnlock,
    solvePuzzle,
    trackPuzzleAttempt,
    getPresentationSeq,
    recordPresentation,
    exportTelemetry,
    getSceneTimes,
    setReadingPage,
    getAnalytics,
    collectCurrentItem,
  }
}
