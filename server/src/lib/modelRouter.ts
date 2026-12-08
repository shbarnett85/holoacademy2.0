/* ── שכבת מודל אחידה: בחירת מנוע (Gemini/Claude) פר-רכיב, עם feature-flags לנסיגה ──
   כל אתר-קריאה שואל engineFor(role) ומנתב בהתאם. קוד Claude נשאר כ-else-branch (ארכוב,
   לא מחיקה) → נסיגה מיידית ע"י שינוי env, בלי deploy.

   flags (env):
     AI_PROVIDER=gemini      — קיצור מאסטר: מפעיל Gemini לכל תפקידי התוכן והבטיחות (אלא אם כובה במפורש ב-0)
     CONTENT_GEMINI=1        — master: כל תפקידי התוכן (לא-בטיחות) → Gemini
     SAFETY_GEMINI=1         — **עצמאי**: בטיחות → Gemini (בלי לגעת בשאר)
     FACTCHECK_GEMINI=1      — **עצמאי**: הוולידציה הלשונית/עובדתית בלבד → Gemini
     CONTENT_CLAUDE_ROLES=a,b — נסיגה פר-רכיב: תפקידים אלה נשארים Claude גם כש-master דלוק
   כולם דורשים GEMINI_API_KEY; בהיעדרו — הכול נשאר Claude.
   ברירת מחדל (בלי env): Claude בכל מקום — בטוח. */
import { hasGeminiKey } from './gemini.js'

export type Role =
  | 'generation' | 'variantPuzzles' | 'factcheck' | 'objectives'
  | 'variantText' | 'phrasing' | 'rephrase' | 'summary' | 'recover' | 'imageprompt'
  | 'safety'

const on = (v: string | undefined) => {
  const f = (v ?? '').trim().toLowerCase()
  return f === '1' || f === 'true' || f === 'on' || f === 'yes'
}

const off = (v: string | undefined) => {
  const f = (v ?? '').trim().toLowerCase()
  return f === '0' || f === 'false' || f === 'off' || f === 'no'
}

export function engineFor(role: Role): 'gemini' | 'claude' {
  if (!hasGeminiKey()) return 'claude'
  const providerGemini = (process.env.AI_PROVIDER ?? '').trim().toLowerCase() === 'gemini'

  if (role === 'safety') {
    if (off(process.env.SAFETY_GEMINI)) return 'claude'
    return on(process.env.SAFETY_GEMINI) || providerGemini ? 'gemini' : 'claude'
  }
  if (role === 'factcheck' && on(process.env.FACTCHECK_GEMINI)) return 'gemini'
  if (off(process.env.CONTENT_GEMINI)) return 'claude'
  if (!on(process.env.CONTENT_GEMINI) && !providerGemini) return 'claude'

  const keep = (process.env.CONTENT_CLAUDE_ROLES ?? '').split(',').map((s) => s.trim()).filter(Boolean)
  return keep.includes(role) ? 'claude' : 'gemini'
}

export const isGemini = (role: Role) => engineFor(role) === 'gemini'
