import { lessonLengthSettings, type HubInfo } from '../../shared/lib/branchRules'
export type { HubInfo } from '../../shared/lib/branchRules'
import { create } from 'zustand'
import { getTurnstileToken } from '../../shared/lib/turnstile'
import { apiFetch } from '../../shared/lib/api'
import { getSession } from '../../shared/lib/staffSession'
import { addGuestQuestId, removeGuestQuestId } from '../../shared/lib/guestLibrary'
import { MAX_LESSON_SUBJECTS } from '../../shared/lib/subjects'

/* ── מצב הביטול של יצירה רצה (מחוץ ל-state — אין בו צורך ברינדור) ──
   ביטול אמיתי, לא הסתרת מסך: ה-fetch/polling נקטעים (AbortController), ורשומת
   ה-stub שנוצרה ב-DB נמחקת — כך גם התוצאה של היצירה הרקעית בשרת נזרקת
   (ה-update שלה יפגוש 0 שורות) ולא נשארת הדמיה יתומה בספרייה. */
let genController: AbortController | null = null
let genQuestId: string | null = null
let genCancelled = false

/* מחיקת ה-stub שבוטל — best-effort (כישלון רשת לא מציג שגיאה למורה שכבר יצא) */
async function discardCancelledQuest(id: string): Promise<void> {
  try {
    await apiFetch(`/api/quests/${id}`, { method: 'DELETE' })
    if (getSession()?.staff.isGuest === true) removeGuestQuestId(id)
  } catch {
    /* ה-stub יישאר כטיוטה ריקה שאפשר למחוק ידנית — עדיף מלחסום את הביטול */
  }
}

/* סוגי החידות הזמינים (מפתחות ודלתות הוא מבנה שיעור — מוצג תחת "סוג השיעור") */
export const PUZZLE_TYPES = [
  { key: 'multipleChoice', label: 'שאלות בחירה מרובה' },
  { key: 'trueFalse', label: 'נכון / לא נכון' },
  { key: 'tileSwap', label: 'פאזל החלפת חלקים' },
  { key: 'memory', label: 'משחק הזיכרון' },
  { key: 'matchPairs', label: 'התאמת זוגות' },
  { key: 'wordCompletion', label: 'השלם את החסר' },
  { key: 'sequenceOrder', label: 'חידת סדר' },
  { key: 'hangman', label: 'פיצוח קוד' },
  { key: 'moralDilemma', label: 'שאלת מוסר' },
] as const

/* ברירת מחדל לשיעור חדש: שאלות בחירה מרובה (3), נכון / לא נכון (1), התאמת זוגות (1) */
export const DEFAULT_PUZZLE_TYPES: Record<string, boolean> = {
  multipleChoice: true,
  trueFalse: true,
  matchPairs: true,
}
export const DEFAULT_PUZZLE_COUNTS: Record<string, number> = {
  multipleChoice: 3,
  trueFalse: 1,
  matchPairs: 1,
}

/* ששת הסגנונות האמנותיים הסופיים (key תואם ל-STYLE_SUFFIX בשרת) */
export const ART_STYLES = [
  { key: 'digital-painting', label: 'ציור דיגיטלי', icon: '🎨' },
  { key: 'realistic', label: 'ריאליסטי', icon: '📷' },
  { key: 'comic', label: 'קומיקס', icon: '💥' },
  { key: 'storybook', label: 'ספר ילדים', icon: '📖' },
  { key: 'anime', label: 'אנימה / מנגה', icon: '🌸' },
  { key: 'pixar-3d', label: 'תלת-ממד מצויר', icon: '🧸' },
] as const

export interface GeneratedQuest {
  id: string
  title: string
  game_data: {
    /* רמת הטקסט (1-20) — קובעת את שכבת הגיל לבדיקת אורך הטקסט (כלל "אורך טקסט לתלמיד") */
    readingScale?: number
    scenes: {
      id: string
      title: string
      narrative?: string
      drHoloDialog?: string
      imagePrompt?: string
      imageUrl?: string
      audioUrl?: string
      drHoloExpression?: string
      puzzle?: {
        type?: string
        question: string
        choices?: { id: string; text: string; isCorrect: boolean }[]
        explanationCorrect?: string
        explanationIncorrect?: string
        gridSize?: number
        words?: string[]
        pairs?: { a: string; b: string }[]
        sentence?: string
        answer?: string
        answers?: string[]
        wordBank?: string[]
        items?: { id: string; text: string; imagePrompt?: string }[]
        correctOrder?: string[]
        orderType?: string
        maxWrong?: number
        situation?: string
        moralChoices?: { text: string; consequence: string }[]
        difficulty?: number
        /* יעד הלמידה שהאתגר בוחן — מזהה מתוך game_data.objectives */
        objectiveId?: string | null
        questions?: {
          question: string
          options: string[]
          correctIndex: number
          explanationCorrect?: string
          explanationIncorrect?: string
          objectiveId?: string
        }[]
      }
      collectableItem?: { id: string; name: string; icon: string; imageUrl?: string }
      choices?: { id: string; text: string; nextSceneId?: string | null; requiredItemIds?: string[]; unlockText?: string }[]
      requiresItemId?: string | null
      unlockText?: string
    }[]
    entrySceneId: string
    isHistorical?: boolean
    /* 'classic': שיעור קלאסי, בלי סיפור */
    lessonKind?: 'classic'
    /* יעדי הלמידה של ההדמיה — האתגרים מתויגים בהם דרך puzzle.objectiveId */
    objectives?: { id: string; text: string }[]
    /* תמונת העטיפה של השיעור: נוצרת עם שאר התמונות (server/src/lib/lessonCover.ts) */
    cover?: { imagePrompt?: string; imageUrl?: string }
    endingGood?: { title: string; narrative: string; drHoloDialog?: string; takeaway?: string; imagePrompt?: string; imageUrl?: string; audioUrl?: string; drHoloExpression?: string }
    endingBad?: { title: string; narrative: string; drHoloDialog?: string; takeaway?: string; imagePrompt?: string; imageUrl?: string; audioUrl?: string; drHoloExpression?: string }
    /* מטא בדיקת עובדות אסינכרונית — נכתב ברקע אחרי היצירה */
    factCheck?: {
      status: 'pending' | 'done'
      warnings?: string[]
      correctedSceneIds?: string[]
      error?: boolean
    }
  }
}

interface CreatorState {
  /* סקציה 1 — תוכן */
  title: string
  /* קוד מקצוע ראשי (shared/lib/subjects.ts) — תמיד הראשון מ-subjects; '' = טרם נבחר */
  subject: string
  /* בחירה מרובה של מקצועות (עד 3) — למשל היסטוריה + אמנות + מדעים */
  subjects: string[]
  curriculum: string
  /* יעדי למידה (אופציונלי, עד 8) — כל אתגר יתויג ביעד שהוא בוחן */
  objectives: string[]
  questType: 'adventure' | 'tour'
  questLength: number

  /* סקציה 2 — חידות */
  puzzleTypes: Record<string, boolean>
  puzzleCounts: Record<string, number>

  /* סקציה 3 — התאמות */
  writingLevel: number
  puzzleDifficulty: number
  includeDrHolo: boolean
  artStyle: string

  /* שיעור ממוקד (מסך סיכום שיעור): התפיסה השגויה שבגללה נוצר השיעור, וההערה שמוצגת בטופס. נמחקים אחרי היצירה / איפוס */
  focusedMisconceptionId: string | null
  focusedNote: string | null

  /* מצב יצירה */
  status: 'idle' | 'generating' | 'done' | 'error'
  genStage: 'story' | 'images'
  imageProgress: { completed: number; total: number } | null
  error: string | null
  result: GeneratedQuest | null
  warnings: string[]
  hub: HubInfo | null

  set: (partial: Partial<CreatorState>) => void
  toggleSubject: (code: string) => void
  togglePuzzle: (key: string) => void
  setPuzzleCount: (key: string, count: number) => void
  generate: () => Promise<void>
  /* ביטול יצירה רצה: קוטע את הרשת, מוחק את ה-stub מה-DB, ומחזיר לטופס */
  cancelGeneration: () => void
  reset: () => void
}

export const useCreatorStore = create<CreatorState>((set, get) => ({
  title: '',
  subject: '',
  subjects: [],
  curriculum: '',
  objectives: [],
  questType: 'adventure',
  questLength: 7,
  puzzleTypes: { ...DEFAULT_PUZZLE_TYPES },
  puzzleCounts: { ...DEFAULT_PUZZLE_COUNTS },
  /* רמת היצירה על סקאלת 1-20 (שכבת גיל 4-17). שני השדות זהים — בורר שכבת-גיל
     יחיד מניע כתיבה+אופי+חידות (ראו CreationForm). דיפולט ו' = רמה 10. */
  writingLevel: 10,
  puzzleDifficulty: 10,
  includeDrHolo: true,
  artStyle: 'digital-painting',
  focusedMisconceptionId: null,
  focusedNote: null,
  status: 'idle',
  genStage: 'story',
  imageProgress: null,
  error: null,
  result: null,
  warnings: [],
  hub: null,

  set: (partial) =>
    set((prev) => {
      const next = { ...prev, ...partial }
      if ('subjects' in partial && partial.subjects !== undefined) {
        next.subject = partial.subjects[0] ?? ''
      } else if ('subject' in partial && partial.subject !== undefined) {
        next.subjects = partial.subject ? [partial.subject] : []
      }
      return next
    }),

  toggleSubject: (code) =>
    set((s) => {
      const has = s.subjects.includes(code)
      const next = has
        ? s.subjects.filter((c) => c !== code)
        : s.subjects.length >= MAX_LESSON_SUBJECTS
          ? s.subjects
          : [...s.subjects, code]
      return { subjects: next, subject: next[0] ?? '' }
    }),

  togglePuzzle: (key) =>
    set((s) => ({
      puzzleTypes: { ...s.puzzleTypes, [key]: !s.puzzleTypes[key] },
      puzzleCounts: { ...s.puzzleCounts, [key]: s.puzzleCounts[key] ?? 1 },
    })),

  setPuzzleCount: (key, count) =>
    set((s) => ({ puzzleCounts: { ...s.puzzleCounts, [key]: count } })),

  /* שליחת הבקשה לשרת — timeout של 10 דקות (יצירת סיפור + תמונות אוטומטית) */
  generate: async () => {
    const s = get()
    const { value: questLength, min, max } = lessonLengthSettings(s.questLength, { types: s.puzzleTypes, counts: s.puzzleCounts })
    if (min > max) {
      set({ status: 'error', error: 'הפחיתו חידות או מפתחות כדי ליצור את השיעור.' })
      return
    }
    set({ status: 'generating', genStage: 'story', imageProgress: null, error: null })

    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 600_000)
    genController = controller
    genQuestId = null
    genCancelled = false

    try {
      /* אימות אנושי בלתי-נראה — נאסף ברקע, בלי שום שלב גלוי למשתמש */
      const turnstileToken = await getTurnstileToken().catch(() => null)
      const res = await apiFetch('/api/quests/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          turnstileToken: turnstileToken ?? undefined,
          title: s.title,
          subjectCode: s.subject,
          subjectCodes: s.subjects.length > 0 ? s.subjects : s.subject ? [s.subject] : undefined,
          curriculum: s.curriculum,
          objectives: s.objectives.filter((o) => o.trim()).length > 0 ? s.objectives.filter((o) => o.trim()) : undefined,
          questType: s.questType,
          questLength,
          puzzlePreferences: {
            types: s.puzzleTypes,
            counts: s.puzzleCounts,
          },
          difficultySettings: {
            writingLevel: s.writingLevel,
            puzzleDifficulty: s.puzzleDifficulty,
          },
          includeDrHolo: true,
          artStyle: s.artStyle,
          ...(s.focusedMisconceptionId ? { focusedMisconceptionId: s.focusedMisconceptionId } : {}),
        }),
      })

      if (!res.ok) {
        const body = await res.json().catch(() => null)
        throw new Error(body?.error ?? 'יצירת השיעור נכשלה')
      }

      /* השרת מחזיר מיד stub עם id; היצירה רצה ברקע. עושים polling ל-GET /:id
         עד שה-game_data מוכן (scenes) או שנכשל (genError). מנתק מ-timeout של proxy. */
      const { quest: stub } = await res.json()
      const questId: string = stub.id
      genQuestId = questId
      /* בוטל בזמן שה-POST רץ (טרם ידענו id, אז לא ניתן היה לבטל דרך cancelGeneration) —
         עכשיו כשה-id בידינו: מוחקים את ה-stub ויוצאים בשקט. המסך כבר חזר לטופס. */
      if (genCancelled) { void discardCancelledQuest(questId); return }
      /* מורה אורח: רושמים את השיעור ל-cache הדפדפן (בידוד per-browser — ראו guestLibrary) */
      if (getSession()?.staff.isGuest === true) addGuestQuestId(questId)
      const deadline = Date.now() + 600_000
      let lastErr = ''
      while (Date.now() < deadline && !genCancelled) {
        await new Promise((r) => setTimeout(r, 2500))
        try {
          const r = await apiFetch(`/api/quests/${questId}`, { signal: controller.signal })
          if (!r.ok) continue
          const body = await r.json()
          const gd = body.quest?.game_data
          if (gd?.genError) { lastErr = gd.genError; break }
          if (gd?.scenes?.length) {
            const meta = gd.genMeta ?? {}
            let quest: GeneratedQuest = body.quest
            const warnings: string[] = Array.isArray(meta.warnings) ? [...meta.warnings] : []

            /* שלב 2 בתוך אותו מסך טעינה: יצירת כל תמונות השיעור אוטומטית ב-SSE */
            set({ genStage: 'images', imageProgress: { completed: 0, total: 0 } })
            try {
              const imgRes = await apiFetch(`/api/quests/${questId}/generate-images`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                signal: controller.signal,
                body: JSON.stringify({}),
              })
              if (imgRes.ok && imgRes.body) {
                const reader = imgRes.body.getReader()
                const decoder = new TextDecoder()
                let buf = ''
                for (;;) {
                  if (genCancelled) { void reader.cancel(); return }
                  const { done, value } = await reader.read()
                  if (done) break
                  buf += decoder.decode(value, { stream: true })
                  const blocks = buf.split('\n\n')
                  buf = blocks.pop() ?? ''
                  for (const block of blocks) {
                    const line = block.split('\n').find((l) => l.startsWith('data: '))
                    if (!line) continue
                    const ev = JSON.parse(line.slice(6)) as {
                      kind?: 'cover' | 'scene' | 'item'
                      sceneId?: string
                      imageUrl?: string
                      completed?: number
                      total?: number
                      done?: boolean
                      warnings?: string[]
                      error?: string
                    }
                    if (ev.imageUrl) {
                      if (ev.kind === 'cover') {
                        quest = { ...quest, game_data: { ...quest.game_data, cover: { ...(quest.game_data.cover ?? {}), imageUrl: ev.imageUrl } } }
                      } else if (ev.kind === 'scene' && ev.sceneId) {
                        quest = {
                          ...quest,
                          game_data: {
                            ...quest.game_data,
                            scenes: quest.game_data.scenes.map((sc) => (sc.id === ev.sceneId ? { ...sc, imageUrl: ev.imageUrl } : sc)),
                          },
                        }
                      } else if (ev.kind === 'item' && ev.sceneId) {
                        quest = {
                          ...quest,
                          game_data: {
                            ...quest.game_data,
                            scenes: quest.game_data.scenes.map((sc) =>
                              sc.id === ev.sceneId && sc.collectableItem
                                ? { ...sc, collectableItem: { ...sc.collectableItem, imageUrl: ev.imageUrl } }
                                : sc,
                            ),
                          },
                        }
                      }
                    }
                    if (typeof ev.completed === 'number' && typeof ev.total === 'number') {
                      set({ imageProgress: { completed: ev.completed, total: ev.total } })
                    }
                    if (ev.done && Array.isArray(ev.warnings)) warnings.push(...ev.warnings)
                    if (ev.error) warnings.push(ev.error)
                  }
                }
              } else if (!imgRes.ok) {
                const errBody = await imgRes.json().catch(() => null)
                if (errBody?.error) warnings.push(errBody.error)
              }
            } catch (imgErr) {
              if (imgErr instanceof DOMException && imgErr.name === 'AbortError') throw imgErr
              /* כשל חלקי בתמונות לא מוחק את השיעור שנוצר — ממשיכים למסך הטיוטה */
              warnings.push('חלק מהתמונות לא נוצרו — אפשר להשלים אותן ממסך העריכה')
            }

            if (genCancelled) return
            /* משיכה אחרונה כדי לקבל גם תיקוני factCheck שהסתיימו ברקע בזמן יצירת התמונות */
            try {
              const fresh = await apiFetch(`/api/quests/${questId}`, { signal: controller.signal })
              if (fresh.ok) {
                const freshBody = await fresh.json()
                if (freshBody?.quest?.game_data?.scenes?.length) quest = freshBody.quest
              }
            } catch { /* נשארים עם המיזוג המקומי */ }

            if (genCancelled) return
            set({ status: 'done', genStage: 'story', imageProgress: null, result: quest, warnings, hub: meta.hub ?? null })
            return
          }
          /* עדיין נוצר (generating) — ממשיכים polling */
        } catch (e) {
          if (e instanceof DOMException && e.name === 'AbortError') throw e
          /* שגיאת רשת חולפת — ננסה שוב בסבב הבא */
        }
      }
      if (genCancelled) return
      throw new Error(lastErr || 'היצירה נמשכה זמן רב מדי — נסו שוב')
    } catch (err) {
      if (genCancelled) return /* ביטול יזום — לא שגיאה; המסך כבר חזר לטופס */
      set({
        status: 'error',
        error:
          err instanceof DOMException && err.name === 'AbortError'
            ? 'היצירה נמשכה יותר מ-10 דקות ונעצרה — נסו שוב'
            : err instanceof Error
              ? err.message
              : 'שגיאה לא צפויה',
      })
    } finally {
      clearTimeout(timer)
      genController = null
    }
  },

  cancelGeneration: () => {
    if (get().status !== 'generating') return
    genCancelled = true
    if (genQuestId) {
      /* ה-stub כבר קיים: קוטעים את ה-polling ומוחקים אותו — התוצאה הרקעית תיזרק */
      genController?.abort()
      void discardCancelledQuest(genQuestId)
    }
    /* לפני קבלת ה-id — לא מנתקים את ה-POST: נותנים לו להסתיים ברקע (שניות
       בודדות) כדי ש-generate יקבל את ה-id וימחק את ה-stub בעצמו (אחרת יתום). */
    set({ status: 'idle', genStage: 'story', imageProgress: null, error: null })
  },

  reset: () => set({
    status: 'idle', genStage: 'story', imageProgress: null, error: null, result: null,
    warnings: [], hub: null, focusedMisconceptionId: null, focusedNote: null,
    puzzleTypes: { ...DEFAULT_PUZZLE_TYPES }, puzzleCounts: { ...DEFAULT_PUZZLE_COUNTS },
  }),
}))
