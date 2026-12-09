/* ──────────────────────────────────────────────────────────────────────────
   variantBuckets — קיבוץ פרופילי תלמידים בכיתה ל"דליים" (Buckets) זהים לפני ייצוא וריאציות.
   · בשיעור ספציפי קיימים רק חלק מסוגי האתגרים (למשל multipleChoice + memory).
     שני תלמידים עם אותו textLevel, אותו moralLevel (אם יש דילמה) ואותן רמות בסוגי האתגרים
     שבאמת קיימים בשיעור — מקבלים גרסה זהה לחלוטין (בלי קשר לרמות שלהם בסוגי אתגרים שלא בשיעור).
   · הקיבוץ מצמצם כיתה של 30 תלמידים ל-4–8 דליים ייחודיים בממוצע, מאפשר מקבול נקי (3 דליים במקביל)
     ושמירה מרוכזת (batch upsert) ל-DB לכל הדלי יחד.
   ────────────────────────────────────────────────────────────────────────── */
import { clampLevel } from '../../../src/shared/lib/difficultyScaling.js'
import type { GameData } from './questSchemas.js'
import type { VariantLevels } from './questVariants.js'

export interface StudentProfileInput {
  studentId: string
  levels: VariantLevels
}

export interface VariantBucket {
  key: string
  levels: VariantLevels
  studentIds: string[]
}

export interface ClassBucketPlan {
  buckets: VariantBucket[]
  totalStudents: number
  uniqueBuckets: number
  savedPercent: number
}

const normType = (t: unknown): string => (t === 'slidingPuzzle' ? 'tileSwap' : typeof t === 'string' ? t : '')

/* חילוץ רשימת סוגי האתגרים שבאמת מופיעים בשיעור (ממוינת וייחודית) */
export function questPuzzleTypes(base: GameData): string[] {
  const types = new Set<string>()
  const scenes = (base.scenes ?? []) as unknown as Array<{ puzzle?: { type?: string } }>
  for (const sc of scenes) {
    const t = normType(sc.puzzle?.type)
    if (t) types.add(t)
  }
  return [...types].sort()
}

/* מפתח קנוני של פרופיל ביחס לסוגי האתגרים של השיעור הנוכחי בלבד */
export function profileBucketKey(levels: VariantLevels, relevantTypes: readonly string[]): string {
  const textLevel = clampLevel(levels.textLevel)
  const parts = [`t:${textLevel}`]
  for (const t of relevantTypes) {
    if (t === 'moralDilemma') {
      parts.push(`m:${clampLevel(levels.moralLevel)}`)
    } else {
      const lv = levels.perPuzzleLevel[t]
      const eff = typeof lv === 'number' ? clampLevel(lv) : clampLevel(Math.round((textLevel / 16) * 10))
      parts.push(`${t}:${eff}`)
    }
  }
  return parts.join('|')
}

export function bucketClassProfiles(
  students: readonly StudentProfileInput[],
  base: GameData,
): ClassBucketPlan {
  const relevantTypes = questPuzzleTypes(base)
  const map = new Map<string, VariantBucket>()

  for (const st of students) {
    const key = profileBucketKey(st.levels, relevantTypes)
    const existing = map.get(key)
    if (existing) {
      existing.studentIds.push(st.studentId)
    } else {
      map.set(key, { key, levels: st.levels, studentIds: [st.studentId] })
    }
  }

  /* דליים גדולים קודם: רוב הכיתה מקבלת גרסה מוכנה מוקדם יותר והחלקים המשותפים נטענים מהר יותר */
  const buckets = [...map.values()].sort((a, b) => b.studentIds.length - a.studentIds.length)
  const totalStudents = students.length
  const uniqueBuckets = buckets.length
  const savedPercent = totalStudents > 0 ? Math.max(0, Math.round(((totalStudents - uniqueBuckets) / totalStudents) * 100)) : 0
  return { buckets, totalStudents, uniqueBuckets, savedPercent }
}
