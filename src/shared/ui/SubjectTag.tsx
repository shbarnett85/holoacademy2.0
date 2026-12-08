/* ──────────────────────────────────────────────────────────────────────────
   SubjectTag — תגית המקצוע של כרטיס השיעור: צבע המקצוע ברקע, ושם המקצוע כתוב עליה.
   כך הצבע לעולם לא מופיע לבד ואין צורך בסמל מקצוע נפרד (CLAUDE.md "שפה חזותית של מקצועות").
   · הצבע ממקור אחד — `subjectTagColors` (shared/lib/subjects.ts); טקסט לבן/כהה לפי הניגודיות הגבוהה יותר (AA, נאכף בבדיקה).
   · "לא סווג" = תגית אפורה עם המילים "לא סווג".
   · mode: 'auto' = לפי ערכת המורה הפעילה; 'dark' = מסכי תלמיד.
   · ring: טבעת בצבע המשטח סביב התגית כשהיא יושבת על תמונה — כדי שתיפרד מהתמונה בכל צבע.
   ────────────────────────────────────────────────────────────────────────── */
import type { CSSProperties } from 'react'
import { subjectTagColors, type SubjectVisualMode } from '../lib/subjects'

export interface SubjectTagProps {
  code: string | null | undefined
  mode?: 'auto' | SubjectVisualMode
  /** md = 16px (כרטיסים), sm = 14px (תמונות קטנות ברשימות) */
  size?: 'md' | 'sm'
  ring?: boolean
  style?: CSSProperties
}

export default function SubjectTag({ code, mode = 'auto', size = 'md', ring = true, style }: SubjectTagProps) {
  void mode /* פלטה אחת: הפרמטר נשאר לתאימות */
  const c = subjectTagColors(code)
  const sm = size === 'sm'
  return (
    <span data-subject-tag={c.code} style={{
      display: 'inline-flex', alignItems: 'center', maxWidth: '100%', boxSizing: 'border-box',
      padding: sm ? '1px 8px' : '2px 11px', borderRadius: 999, lineHeight: 1.35,
      fontFamily: 'var(--font-display)', fontSize: sm ? 14 : 16, fontWeight: 800, whiteSpace: 'nowrap',
      /* בועת טקסט קבועה (רקע לבן וטקסט בדיו) מוקפת מסגרת עבה בצבע המקצוע; טבעת דיו דקה מפרידה מהתמונה */
      background: 'var(--color-surface)', color: 'var(--color-ink)',
      border: `${sm ? 3 : 4}px solid ${c.bg}`,
      boxShadow: ring ? '0 0 0 1.5px var(--color-ink)' : undefined,
      ...style,
    }}>
      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{c.label}</span>
    </span>
  )
}
