import { createHash } from 'node:crypto'
import { supabaseAdmin } from './supabase.js'
import { hasQuestVariants } from './activeColumn.js'
import { warn } from './log.js'
import type { GameData } from './questSchemas.js'
import { clampLevel } from '../../../src/shared/lib/difficultyScaling.js'
import { writePuzzleParts, writeTextPart } from './variantCheck.js'
import {
  baseTextLevel, composeVariant, usablePart, isPointed, niqqudPuzzlePart, niqqudTextPart, puzzleNeeds, puzzleTextOf,
  storyTextOf, stripPuzzleNiqqud, stripTextNiqqud,
  type PuzzlePart, type TextPart, type VariantLevels,
} from './questVariants.js'

/* ── שיתוף של חלקי הגרסאות האישיות ───────────────────────────────────────────
   גרסה אישית אינה אישית באמת: היא הרכבה של חלקים, וכל חלק נכתב לרמה ולא לתלמיד.
   · טקסט הסיפור: גרסה אחת לכל רמת טקסט. כל התלמידים ברמה 5 מקבלים את אותו טקסט.
   · כל אתגר: גרסה אחת לכל רמה של סוג האתגר הזה.
   תלמיד עם טקסט ברמה 5 ופאזל ברמה 6 ותלמיד עם טקסט ברמה 6 ופאזל ברמה 5 חולקים חלקים
   עם תלמידים אחרים: לארבעה צירופים של שתי רמות נכתבים שני טקסטים ושני אתגרים, לא ארבעה מכל אחד.
   חלק שהרמה שלו היא הרמה שבה השיעור עצמו כתוב לא נכתב בכלל: משמש החלק של השיעור.
   חלק שנכתב עובר בדיקה לשונית לפני שהוא משותף (lib/variantCheck.ts): פעם אחת לחלק, לא לכל תלמיד.

   איפה החלקים נשמרים: בזיכרון של התהליך, ובנוסף בגרסאות השמורות של התלמידים עצמם
   (quest_variants): כל שורה רושמת אילו חלקים היא מחזיקה (profile_snapshot.parts), ותהליך חדש
   טוען מהן את החלקים בפעם הראשונה שהוא פוגש את השיעור. כך אותה רמה מקבלת את אותה גרסה
   גם אחרי הפעלה מחדש של השרת, בלי טבלה חדשה.

   מפתח של חלק כולל טביעת אצבע של המקור שלו בשיעור. מורה שערך סצנה: החלקים של מה שהשתנה
   נכתבים מחדש, והשאר נשארים.

   שתי בקשות במקביל לאותו חלק: השנייה מחכה לראשונה ולא כותבת בעצמה. */

const MAX_QUESTS = 40
const MAX_PARTS = 800
const FAIL_TTL_MS = 10 * 60_000 /* חלק שהכתיבה שלו נכשלה לא נכתב שוב לכל תלמיד: ממתינים לפני ניסיון נוסף */
const NIQQUD_MAX_LEVEL = 6      /* עד רמת הטקסט הזאת התלמיד מקבל ניקוד מלא */
const N = '|n'                  /* סיומת המפתח של הצורה המנוקדת של חלק */

const short = (x: unknown): string => createHash('sha1').update(JSON.stringify(x)).digest('hex').slice(0, 12)
const textPrefix = (story: TextPart): string => `t|${short(story)}|`
const puzzlePrefix = (sceneId: string, puzzle: unknown, type: string): string => `p|${sceneId}|${short(puzzle)}|${type}|`

/* מה שורה שמורה מחזיקה: המפתחות של החלקים שנכתבו (לא של מה שנלקח מהשיעור כמו שהוא) */
export interface VariantPartsRecord { v: 1; text: string | null; puzzles: Record<string, string> }

export function partsRecordOf(snapshot: unknown): VariantPartsRecord | null {
  const p = (snapshot as { parts?: unknown } | null)?.parts as { v?: unknown; text?: unknown; puzzles?: unknown } | undefined
  if (!p || p.v !== 1) return null
  const puzzles: Record<string, string> = {}
  if (p.puzzles && typeof p.puzzles === 'object') {
    for (const [k, v] of Object.entries(p.puzzles as Record<string, unknown>)) if (typeof v === 'string') puzzles[k] = v
  }
  return { v: 1, text: typeof p.text === 'string' ? p.text : null, puzzles }
}

export interface VariantStore {
  /* מה כל גרסה שמורה של השיעור מחזיקה (שורות קטנות, החדשות קודם) */
  records(questId: string): Promise<{ id: string; parts: VariantPartsRecord | null }[]>
  /* הגרסאות עצמן, רק של השורות שביקשו */
  gameData(ids: string[]): Promise<{ id: string; gameData: GameData }[]>
}

export const dbVariantStore: VariantStore = {
  async records(questId) {
    if (!(await hasQuestVariants())) return []
    const { data, error } = await supabaseAdmin
      .from('quest_variants').select('id, profile_snapshot').eq('quest_id', questId)
      .order('created_at', { ascending: false }).limit(1000)
    if (error) throw new Error(error.message)
    return ((data ?? []) as { id: string; profile_snapshot: unknown }[]).map((r) => ({ id: r.id, parts: partsRecordOf(r.profile_snapshot) }))
  },
  async gameData(ids) {
    const out: { id: string; gameData: GameData }[] = []
    for (let i = 0; i < ids.length; i += 20) {
      const { data, error } = await supabaseAdmin.from('quest_variants').select('id, game_data').in('id', ids.slice(i, i + 20))
      if (error) throw new Error(error.message)
      for (const r of (data ?? []) as { id: string; game_data: GameData | null }[]) if (r.game_data) out.push({ id: r.id, gameData: r.game_data })
    }
    return out
  },
}

export interface VariantShareDeps {
  /* כתיבה של חלק ובדיקה שלו (ברירת המחדל: lib/variantCheck.ts). מה שמוחזר הוא מה שמשותף */
  buildText?: typeof writeTextPart
  buildPuzzles?: typeof writePuzzleParts
  niqqudText?: typeof niqqudTextPart
  niqqudPuzzle?: typeof niqqudPuzzlePart
  store?: VariantStore | null
  now?: () => number
  log?: (msg: string) => void
}

export interface VariantResult {
  gameData: GameData
  /* נשמר ב-profile_snapshot.parts של השורה */
  parts: VariantPartsRecord
  /* מה הבקשה הזאת כתבה בעצמה (קריאות למודל) */
  made: { text: boolean; puzzles: number }
  /* מה נלקח מחלק שכבר נכתב לתלמיד אחר */
  shared: { text: boolean; puzzles: number }
}

export interface VariantJob {
  /* מה הבקשה הזאת עומדת לכתוב בעצמה. הכול false/0: הגרסה מורכבת מחלקים קיימים, בלי קריאה למודל */
  toMake: { text: boolean; puzzles: number }
  /* ויתור על החלקים שנתפסו ועוד לא נכתבו (למשל כשהתקרה היומית מלאה). מי שמחכה להם ממשיך בלעדיהם. מותר לקרוא תמיד */
  release(): void
  run(): Promise<VariantResult>
}

type Part = TextPart | PuzzlePart
interface Claim { key: string; promise: Promise<Part | null>; settle(v: Part | null): void }
type Slot =
  | { kind: 'lesson' }                                              /* החלק של השיעור עצמו */
  | { kind: 'ready'; key: string; value: Part }
  | { kind: 'wait'; key: string; promise: Promise<Part | null> }    /* בקשה אחרת כותבת אותו עכשיו */
  | { kind: 'mine'; key: string; claim: Claim }
  | { kind: 'skip' }                                                /* נכשל לאחרונה: בלי ניסיון נוסף כרגע */
interface Memo { seeded: Promise<void> | null; parts: Map<string, Part>; inflight: Map<string, Promise<Part | null>>; failed: Map<string, number> }

export function createVariantShare(deps: VariantShareDeps = {}) {
  const buildText = deps.buildText ?? writeTextPart
  const buildPuzzles = deps.buildPuzzles ?? writePuzzleParts
  const niqqudText = deps.niqqudText ?? niqqudTextPart
  const niqqudPuzzle = deps.niqqudPuzzle ?? niqqudPuzzlePart
  const store = deps.store ?? null
  const now = deps.now ?? Date.now
  const log = deps.log ?? ((m: string) => warn(m))
  const memos = new Map<string, Memo>()

  const memoOf = (questId: string): Memo => {
    let m = memos.get(questId)
    if (m) memos.delete(questId) /* שימוש אחרון: לסוף התור */
    else m = { seeded: null, parts: new Map(), inflight: new Map(), failed: new Map() }
    memos.set(questId, m)
    if (memos.size > MAX_QUESTS) memos.delete(memos.keys().next().value as string)
    return m
  }
  const put = (m: Memo, key: string, v: Part): void => {
    m.parts.set(key, v)
    if (m.parts.size > MAX_PARTS) m.parts.delete(m.parts.keys().next().value as string)
  }
  const claim = (m: Memo, key: string): Claim => {
    let done = false
    let resolve!: (v: Part | null) => void
    const promise = new Promise<Part | null>((r) => { resolve = r })
    m.inflight.set(key, promise)
    return {
      key, promise,
      settle(v) {
        if (done) return
        done = true
        if (m.inflight.get(key) === promise) m.inflight.delete(key)
        if (v) put(m, key, v)
        resolve(v)
      },
    }
  }
  const lookup = (m: Memo, key: string): Slot => {
    const hit = m.parts.get(key)
    if (hit) return { kind: 'ready', key, value: hit }
    const running = m.inflight.get(key)
    if (running) return { kind: 'wait', key, promise: running }
    const failedAt = m.failed.get(key)
    if (failedAt !== undefined && now() - failedAt < FAIL_TTL_MS) return { kind: 'skip' }
    return { kind: 'mine', key, claim: claim(m, key) }
  }
  const valueOf = async (s: Slot): Promise<Part | null> =>
    s.kind === 'ready' ? s.value : s.kind === 'wait' ? s.promise : s.kind === 'mine' ? s.claim.promise : null

  /* הצורה המנוקדת של חלק (Dicta, בלי עלות): פעם אחת לכל חלק. null: הניקוד לא הצליח, ולא נשמר דבר */
  const pointed = async (m: Memo, key: string, make: () => Promise<Part>, ok: (v: Part) => boolean): Promise<Part | null> => {
    const hit = m.parts.get(key)
    if (hit) return hit
    const running = m.inflight.get(key)
    if (running) return running
    const c = claim(m, key)
    let v: Part | null = null
    try {
      const made = await make()
      if (ok(made)) v = made
    } catch { /* בלי ניקוד */ }
    c.settle(v)
    return v
  }

  /* טעינה חד-פעמית (לתהליך ולשיעור) של חלקים שכבר נכתבו, מהגרסאות השמורות של התלמידים.
     נטענות רק שורות שמחזיקות חלק שמתאים לשיעור כמו שהוא עכשיו, ושורה אחת לכל חלק. */
  const seed = async (m: Memo, questId: string, base: GameData): Promise<void> => {
    if (!store) return
    if (!m.seeded) {
      m.seeded = (async () => {
        const records = await store.records(questId)
        const prefixes = [textPrefix(storyTextOf(base))]
        for (const sc of base.scenes as unknown as { id: string; puzzle?: { type?: string } }[]) {
          if (sc.puzzle?.type) prefixes.push(puzzlePrefix(sc.id, sc.puzzle, sc.puzzle.type === 'slidingPuzzle' ? 'tileSwap' : sc.puzzle.type))
        }
        const current = (key: string): boolean => prefixes.some((p) => key.startsWith(p))
        const want = new Map<string, { id: string; sceneId: string | null }>()
        for (const r of records) {
          if (!r.parts) continue
          if (r.parts.text && current(r.parts.text) && !want.has(r.parts.text)) want.set(r.parts.text, { id: r.id, sceneId: null })
          for (const [sceneId, key] of Object.entries(r.parts.puzzles)) {
            if (current(key) && !want.has(key)) want.set(key, { id: r.id, sceneId })
          }
        }
        if (want.size === 0) return
        const rows = await store.gameData([...new Set([...want.values()].map((w) => w.id))])
        const byId = new Map(rows.map((r) => [r.id, r.gameData]))
        const keep = (key: string, value: Part, strip: () => Part): void => {
          if (!m.parts.has(key)) put(m, key, value)
          /* רק הצורה המנוקדת נשמרה: הצורה הרגילה נגזרת ממנה, כדי שתלמיד בלי ניקוד יקבל את אותה גרסה */
          if (key.endsWith(N) && !m.parts.has(key.slice(0, -N.length))) put(m, key.slice(0, -N.length), strip())
        }
        for (const [key, w] of want) {
          const gd = byId.get(w.id)
          if (!gd) continue
          if (w.sceneId === null) {
            const text = storyTextOf(gd)
            if (Object.keys(text).length > 0) keep(key, text, () => stripTextNiqqud(text))
          } else {
            const puzzle = (gd.scenes as unknown as { id: string; puzzle?: PuzzlePart }[]).find((s) => s.id === w.sceneId)?.puzzle
            if (puzzle) keep(key, puzzle, () => stripPuzzleNiqqud(puzzle))
          }
        }
      })().catch((err: unknown) => {
        m.seeded = null /* ניסיון נוסף בבקשה הבאה */
        log(`[variant] טעינת החלקים השמורים נכשלה, ממשיכים בלעדיהם: ${err instanceof Error ? err.message : String(err)}`)
      })
    }
    await m.seeded
  }

  return {
    /* בודק אילו חלקים חסרים לגרסה של תלמיד ברמות האלה, ותופס אותם (כדי שבקשה אחרת לא תכתוב אותם במקביל).
       הקורא מחייב את התקציב לפי toMake, ואז קורא ל-run; אם החיוב נדחה: release. */
    async prepare(questId: string, base: GameData, levels: VariantLevels): Promise<VariantJob> {
      const lv: VariantLevels = { textLevel: clampLevel(levels.textLevel), perPuzzleLevel: levels.perPuzzleLevel, moralLevel: clampLevel(levels.moralLevel) }
      const m = memoOf(questId)
      await seed(m, questId, base)

      /* ── מכאן ועד ה-return אין await: הבדיקה והתפיסה של החלקים החסרים הן צעד אחד ── */
      const story = storyTextOf(base)
      const hasStory = Object.keys(story).length > 0
      const textSlot: Slot = !hasStory || baseTextLevel(base) === lv.textLevel ? { kind: 'lesson' } : lookup(m, textPrefix(story) + lv.textLevel)
      const sceneById = new Map((base.scenes as unknown as { id: string; puzzle?: PuzzlePart }[]).map((s) => [s.id, s]))
      const puzzleSlots = puzzleNeeds(base, lv).map((need) => {
        const src = sceneById.get(need.sceneId)?.puzzle as PuzzlePart
        const prefix = puzzlePrefix(need.sceneId, src, need.type)
        const slot: Slot = need.regen && need.level !== null ? lookup(m, prefix + need.level) : { kind: 'lesson' }
        return { need, src, prefix, slot }
      })
      const myPuzzles = puzzleSlots.flatMap((p) => (p.slot.kind === 'mine' ? [{ need: p.need, claim: p.slot.claim }] : []))
      const claims: Claim[] = [...(textSlot.kind === 'mine' ? [textSlot.claim] : []), ...myPuzzles.map((p) => p.claim)]

      const run = async (): Promise<VariantResult> => {
        /* 1. כתיבת מה שחסר: הטקסט (haiku) והאתגרים (Sonnet, קריאה אחת) במקביל */
        const work: Promise<void>[] = []
        if (textSlot.kind === 'mine') {
          const c = textSlot.claim
          work.push((async () => {
            let v: TextPart | null = null
            try { v = await buildText(base, lv.textLevel) } catch (err) { log(`[variant] כתיבת הטקסט נכשלה: ${err instanceof Error ? err.message : String(err)}`) }
            if (!v) m.failed.set(c.key, now())
            c.settle(v)
          })())
        }
        if (myPuzzles.length > 0) {
          work.push((async () => {
            let made = new Map<string, PuzzlePart>()
            try {
              made = await buildPuzzles(base, myPuzzles.map((p) => ({ sceneId: p.need.sceneId, type: p.need.type, level: p.need.level as number, fqCount: p.need.fqCount })))
            } catch (err) { log(`[variant] כתיבת האתגרים נכשלה: ${err instanceof Error ? err.message : String(err)}`) }
            for (const p of myPuzzles) {
              const v = made.get(p.need.sceneId) ?? null
              if (!v) m.failed.set(p.claim.key, now())
              p.claim.settle(v)
            }
          })())
        }
        await Promise.all(work)

        const needPoints = lv.textLevel <= NIQQUD_MAX_LEVEL

        /* 2. הטקסט: החלק של הרמה (או הטקסט של השיעור), ולקורא מתחיל הצורה המנוקדת שלו */
        const written = (await valueOf(textSlot)) as TextPart | null
        let text: TextPart | null = written
        let textKey: string | null = written && 'key' in textSlot ? textSlot.key : null
        if (needPoints && hasStory) {
          const plain = written ?? story
          /* טקסט שנכתב מנוקד תמיד ב-Dicta (ניקוד של מודל לא אמין); הטקסט של השיעור רק אם הוא עוד לא מנוקד */
          if (written || !isPointed(plain)) {
            const key = (textKey ?? textPrefix(story) + 'lesson') + N
            const p = (await pointed(m, key, () => niqqudText(plain), (v) => isPointed(v as TextPart))) as TextPart | null
            if (p) { text = p; if (textKey) textKey = key }
          }
        }

        /* 3. האתגרים: לכל אחד החלק של הרמה שלו (או האתגר של השיעור), ולקורא מתחיל הצורה המנוקדת */
        const placed = new Map<string, { part: PuzzlePart; level: number | null }>()
        const record: Record<string, string> = {}
        let madePuzzles = 0
        let sharedPuzzles = 0
        await Promise.all(puzzleSlots.map(async (p) => {
          const candidate = (await valueOf(p.slot)) as PuzzlePart | null
          const got = candidate && usablePart(candidate, p.need.type, p.need.fqCount, p.need.level) ? candidate : null
          let part: PuzzlePart = got ?? p.src
          let key: string | null = got && 'key' in p.slot ? p.slot.key : null
          if (got) { if (p.slot.kind === 'mine') madePuzzles++; else sharedPuzzles++ }
          if (needPoints) {
            const texts = puzzleTextOf(part)
            if (Object.keys(texts).length > 0 && (got || !isPointed(texts))) {
              const plain = part
              const nKey = (key ?? p.prefix + 'lesson') + N
              const withPoints = (await pointed(m, nKey, () => niqqudPuzzle(plain), (v) => isPointed(puzzleTextOf(v as PuzzlePart)))) as PuzzlePart | null
              if (withPoints && usablePart(withPoints, p.need.type, p.need.fqCount, p.need.level)) {
                part = withPoints
                if (key) key = nKey
              }
            }
          }
          if (part !== p.src) placed.set(p.need.sceneId, { part, level: p.need.level })
          if (key) record[p.need.sceneId] = key
        }))

        return {
          gameData: composeVariant(base, lv, text, placed),
          parts: { v: 1, text: textKey, puzzles: record },
          made: { text: textSlot.kind === 'mine' && !!written, puzzles: madePuzzles },
          shared: { text: textSlot.kind !== 'mine' && !!written, puzzles: sharedPuzzles },
        }
      }

      return {
        toMake: { text: textSlot.kind === 'mine', puzzles: myPuzzles.length },
        release: () => { for (const c of claims) c.settle(null) },
        run,
      }
    },
    /* לבדיקות ולאבחון */
    size(questId: string): number { return memos.get(questId)?.parts.size ?? 0 },
  }
}

export type VariantShare = ReturnType<typeof createVariantShare>

const underTest = (): boolean => process.env.NODE_ENV === 'test' || !!process.env.VITEST

/* המופע של השרת. בבדיקות: בלי מסד, החלקים בזיכרון בלבד */
let live: VariantShare = createVariantShare({ store: underTest() ? null : dbVariantStore })
export function resetVariantShareForTests(deps: VariantShareDeps = {}): void { live = createVariantShare(deps) }

export function prepareVariant(questId: string, base: GameData, levels: VariantLevels): Promise<VariantJob> {
  return live.prepare(questId, base, levels)
}
