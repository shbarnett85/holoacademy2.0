import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { apiFetch } from '../../shared/lib/api'
import { prepareSourceUpload } from './sourceUpload'
import { BILLING_TEXT } from '../../shared/lib/billing'
import { playSound } from '../../shared/lib/sound'
import { MAX_LESSON_SUBJECTS, SUBJECTS, subjectName, subjectTagColors } from '../../shared/lib/subjects'
import { ART_STYLES, PUZZLE_TYPES, useCreatorStore } from './creatorStore'
import HoloIcon, { type HoloIconName } from '../../shared/ui/HoloIcon'
import GeneratingScreen from './GeneratingScreen'
import QuestPreview from './QuestPreview'
import StudioTopBar from './StudioTopBar'
import { glass, micro } from './studioStyles'
import { GRADE_LEVEL_MIN, GRADE_LEVEL_MAX, levelToGradeLabel } from '../../shared/lib/difficultyCalibration'
import Tooltip from '../../shared/ui/Tooltip'
import BrandIcon from '../../shared/ui/BrandIcon'
import { TT, TT_PUZZLE, TT_SIM, TT_ART } from './tooltips'
import StylePreview, { STYLE_PREVIEW_SRC, isCoarsePointer, preloadStylePreviews } from './StylePreview'
import { fieldStyle, infoChip, panelAi, panelInner, panelWrong } from '../../styles/ui'
import { lessonLengthSettings, sectionCount, selectedKeys, MAX_KEYS } from '../../shared/lib/branchRules'
import { LESSON_TITLE_MAX, LESSON_CONTENT_MAX } from '../../shared/lib/lessonLimits'

/* שכבת-גיל לפי רמה (סקאלת 1-20) — מקור יחיד מ-difficultyCalibration */
function gradeLabel(level: number): string {
  return levelToGradeLabel(level)
}
/* תצוגה: "גן"/"תואר ראשון" כמות-שהם, אחרת "כיתה X" */
function gradeText(level: number): string {
  const g = levelToGradeLabel(level)
  return g === 'גן' || g.includes('תואר') ? g : `כיתה ${g}`
}

const SIM_TYPES = [
  { key: 'adventure', label: 'הרפתקה', desc: 'סיפור שחומר הלימוד מסתתר בו' },
  { key: 'tour', label: 'שיעור קלאסי', desc: 'הסבר ישיר, בלי סיפור' },
] as const

const fieldLabel: React.CSSProperties = { fontSize: 12, color: 'var(--color-muted)', fontWeight: 500, marginBottom: 6, display: 'block' }
/* שדה קלט: לבן עם קו דיו 2px. בלי outline:none, כדי שטבעת הפוקוס של cf-in תופיע */
const inputBase: React.CSSProperties = { ...fieldStyle, width: '100%', padding: '10px 12px', fontSize: 14, fontFamily: 'var(--font-display)' }
/* תג מידע שאינו לחיץ */
const chip: React.CSSProperties = { ...infoChip, fontSize: 11.5, fontWeight: 600, padding: '5px 11px', borderRadius: 20, whiteSpace: 'nowrap' }
/* הודעת שגיאה קטנה בתוך משטח */
const errorNote: React.CSSProperties = { ...panelWrong, borderRadius: 10, padding: '6px 10px', fontSize: 13 }

function PanelHead({ icon, title, kicker }: { icon: React.ReactNode; title: string; kicker: string }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 16 }}>
      <span style={{ display: 'grid', placeItems: 'center', width: 30, height: 30, borderRadius: 9, background: 'var(--color-machine-tint)', border: '2px solid var(--color-ink)', color: 'var(--color-ink)' }}>{icon}</span>
      <div style={{ flex: 1 }}>
        <div style={{ fontSize: 15.5, fontWeight: 700, color: 'var(--color-machine-deep)' }}>{title}</div>
        <div style={{ ...micro, marginTop: 2 }}>{kicker}</div>
      </div>
    </div>
  )
}

function FormNotice({ role, children }: { role: 'alert' | 'status'; children: React.ReactNode }) {
  return (
    <p
      role={role}
      style={{
        margin: '8px 2px 0',
        padding: '6px 10px',
        borderRadius: 10,
        fontSize: 12.5,
        background: 'var(--color-human-tint)',
        color: 'var(--color-human-deep)',
        border: '1px solid var(--color-human-deep)',
      }}
    >
      {children}
    </p>
  )
}

/* סרגל בחירה — המילוי לפי הערך דרך --p */
function NeonSlider({ label, value, min, max, onChange }: { label: string; value: number; min: number; max: number; onChange: (n: number) => void }) {
  const p = min === max ? 100 : ((value - min) / (max - min)) * 100
  /* צליל קליק בלחיצה ובשחרור — אך בלחיצה בודדת (ללא גרירה) רק קליק אחד:
     pointerdown מנגן תמיד; pointerup מנגן רק אם הייתה תזוזה (גרירה) בין הלחיצה לשחרור. */
  const pressed = useRef(false)
  const moved = useRef(false)
  return <input aria-label={label} type="range" min={min} max={max} value={value}
    onChange={(e) => onChange(Number(e.target.value))}
    onPointerDown={() => { pressed.current = true; moved.current = false; playSound('click') }}
    onPointerMove={() => { if (pressed.current) moved.current = true }}
    onPointerUp={() => { if (pressed.current && moved.current) playSound('click'); pressed.current = false }}
    onPointerCancel={() => { pressed.current = false }}
    style={{ '--p': p + '%' } as React.CSSProperties} />
}

function Toggle({ on, onClick }: { on: boolean; onClick: () => void }) {
  return (
    <button onClick={onClick} style={{ width: 42, height: 23, borderRadius: 20, padding: 0, cursor: 'pointer', flex: '0 0 auto', position: 'relative', transition: 'background-color .2s', border: '2px solid var(--color-ink)', background: on ? 'var(--color-action)' : 'var(--color-surface)' }}>
      <span style={{ position: 'absolute', top: 2, [on ? 'left' : 'right']: 2, width: 15, height: 15, borderRadius: '50%', background: 'var(--color-ink)' }} />
    </button>
  )
}


const ICON = {
  sliders: <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round"><line x1="4" y1="21" x2="4" y2="14" /><line x1="4" y1="10" x2="4" y2="3" /><line x1="12" y1="21" x2="12" y2="12" /><line x1="12" y1="8" x2="12" y2="3" /><line x1="20" y1="21" x2="20" y2="16" /><line x1="20" y1="12" x2="20" y2="3" /><line x1="1" y1="14" x2="7" y2="14" /><line x1="9" y1="8" x2="15" y2="8" /><line x1="17" y1="16" x2="23" y2="16" /></svg>,
  grid: <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7"><rect x="3" y="3" width="7" height="7" /><rect x="14" y="3" width="7" height="7" /><rect x="14" y="14" width="7" height="7" /><rect x="3" y="14" width="7" height="7" /></svg>,
  bot: <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="11" width="18" height="10" rx="2" /><circle cx="12" cy="5" r="2" /><path d="M12 7v4" /><line x1="8" y1="16" x2="8" y2="16" /><line x1="16" y1="16" x2="16" y2="16" /></svg>,
}

function Studio() {
  const navigate = useNavigate()
  /* טעינה מוקדמת של שש תמונות ההדגמה — כדי שה-hover יהיה מיידי */
  useEffect(() => { preloadStylePreviews(ART_STYLES.map((a) => a.key)) }, [])
  const s = useCreatorStore()

  /* שיפור תוכן הלימוד עם AI */
  const [enhancing, setEnhancing] = useState(false)
  const [enhanceError, setEnhanceError] = useState<string | null>(null)
  const [comparison, setComparison] = useState<{ original: string; enhanced: string } | null>(null)

  async function enhanceContent() {
    if (enhancing) return
    const original = s.curriculum
    const wasEmpty = original.trim() === ''
    setEnhancing(true)
    setEnhanceError(null)
    setComparison(null)
    try {
      const res = await apiFetch('/api/ai/enhance-content', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: s.title, content: original, writingLevel: s.writingLevel, questType: s.questType }),
      })
      if (!res.ok) {
        /* תקרה יומית, קצב או טקסט ארוך מדי: ההודעה של השרת כתובה למורה. כל כישלון אחר: ההודעה הכללית */
        const body = res.status === 429 || res.status === 400 ? await res.json().catch(() => null) : null
        throw new Error(body?.error ?? '')
      }
      const { enhanced } = await res.json()
      if (!enhanced) throw new Error()
      if (wasEmpty) s.set({ curriculum: enhanced })
      else setComparison({ original, enhanced })
    } catch (e) {
      setEnhanceError(e instanceof Error && e.message ? e.message : 'השיפור נכשל, נסה שוב')
    } finally {
      setEnhancing(false)
    }
  }

  /* חילוץ תוכן לימודי מקובץ PDF או צילום דף ספר לימוד (Gemini Multimodal) */
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const [importingFile, setImportingFile] = useState(false)
  const [importNote, setImportNote] = useState<string | null>(null)
  const [importError, setImportError] = useState<string | null>(null)

  async function handleSourceFile(file: File | undefined) {
    if (!file || importingFile) return
    setImportingFile(true)
    setImportError(null)
    setImportNote(null)
    setEnhanceError(null)
    try {
      const prepared = await prepareSourceUpload(file)
      const res = await apiFetch('/api/ai/extract-source', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...prepared, writingLevel: s.writingLevel }),
      })
      const body = (await res.json().catch(() => null)) as {
        title?: string
        subjectCode?: string | null
        curriculum?: string
        objectives?: string[]
        error?: string
      } | null
      if (!res.ok || !body) throw new Error(body?.error ?? 'חילוץ הקובץ נכשל, נסו שוב')
      const patch: Partial<typeof s> = {}
      if (body.curriculum) patch.curriculum = body.curriculum
      if (!s.title.trim() && body.title) patch.title = body.title
      if (s.objectives.length === 0 && Array.isArray(body.objectives) && body.objectives.length > 0) {
        patch.objectives = body.objectives
      }
      s.set(patch)
      if (s.subjects.length === 0 && body.subjectCode && SUBJECTS.some((sub) => sub.code === body.subjectCode)) {
        s.toggleSubject(body.subjectCode)
      }
      setImportNote(`חולץ מתוך "${file.name}" — אפשר לערוך לפני היצירה`)
    } catch (e) {
      setImportError(e instanceof Error && e.message ? e.message : 'קריאת הקובץ נכשלה — נסו שוב')
    } finally {
      setImportingFile(false)
      if (fileInputRef.current) fileInputRef.current.value = ''
    }
  }

  /* חילוץ יעדי למידה מהנושא + תוכן הלימוד (haiku) */
  const [extractingObj, setExtractingObj] = useState(false)
  const [objError, setObjError] = useState<string | null>(null)

  async function extractObjectives() {
    if (extractingObj) return
    if (!s.title.trim() && !s.curriculum.trim()) { setObjError('כתבו קודם נושא או תוכן לימוד'); return }
    setExtractingObj(true)
    setObjError(null)
    try {
      const res = await apiFetch('/api/ai/extract-objectives', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: s.title, curriculum: s.curriculum, writingLevel: s.writingLevel }),
      })
      const body = await res.json().catch(() => null)
      if (!res.ok) throw new Error(body?.error)
      const objectives = (body?.objectives ?? []) as string[]
      if (objectives.length === 0) throw new Error()
      s.set({ objectives })
    } catch (e) {
      setObjError(e instanceof Error && e.message ? e.message : 'החילוץ נכשל, נסה שוב')
    } finally {
      setExtractingObj(false)
    }
  }

  /* מקצוע הוא שדה חובה — קובע את הפרומפט, את הסיווג ואת פרופיל הרמות של התלמיד */
  const selection = { types: s.puzzleTypes, counts: s.puzzleCounts }
  const keys = selectedKeys(selection)
  const { min: minLength, max: maxLength, value: length } = lessonLengthSettings(s.questLength, selection)
  const canSubmit = s.title.trim().length > 0 && s.subject !== '' && minLength <= maxLength
  const activePuzzles = PUZZLE_TYPES.filter((p) => s.puzzleTypes[p.key]).length + (s.puzzleTypes.finalQuiz ? 1 : 0)
  const artLabel = ART_STYLES.find((a) => a.key === s.artStyle)?.label
  const simLabel = SIM_TYPES.find((t) => t.key === s.questType)?.label

  const col: React.CSSProperties = { display: 'flex', flexDirection: 'column', gap: 18, minWidth: 0 }

  return (
    <div className="cf holo-page-enter" dir="rtl" style={{ position: 'relative', minHeight: '100vh', overflowX: 'clip', display: 'flex', flexDirection: 'column', fontFamily: 'var(--font-display)', background: 'var(--page-background)' }}>
      <button type="button" className="cf-skip holo-button holo-button--staff"
        onClick={() => document.querySelector<HTMLButtonElement>('.cf .holo-button--subject')?.focus()}>
        מעבר לבחירת מקצוע ולנושא השיעור
      </button>
      <style>{`
        .cf-skip { position: absolute; inset-inline-start: 1rem; top: 1rem; z-index: 90; }
        .cf-skip:not(:focus) { clip-path: inset(50%); width: 1px; height: 1px; overflow: hidden; pointer-events: none; }
        @keyframes cf-spin { to { transform: rotate(360deg); } }
        /* הכפתורים באולפן נשארים בגופן התצוגה של המסך (המחלקה holo-button קובעת Heebo) */
        .cf .holo-button { font-family: inherit; }
        /* כל עמודה ממלאת לפחות את גובה המסך, אך כשהעמודה של החידות גדלה מעבר לו — רק היא גדלה (align-items: flex-start) */
        .cf-col { min-height: calc(100vh - 106px); }
        @media (max-width: 1120px) { .cf-col { min-height: auto; } }
        select.cf-in option { background: var(--color-surface); color: var(--color-ink); }
        select.cf-in option:checked { background: var(--color-machine-tint); color: var(--color-ink); }`}</style>

      <StudioTopBar active="create" />

      {/* ===== גוף — 3 עמודות עצמאיות בגובהן (גדילה של חידות לא מותחת את התאמות ולא מזיזה את כפתור "צור שיעור") ===== */}
      <div data-studio-content className="holo-tab-enter" style={{ position: 'relative', zIndex: 2, flex: 1, minHeight: 0, display: 'flex', gap: 18, padding: '12px 30px 26px', flexWrap: 'wrap', alignItems: 'flex-start' }}>

        {/* חידות (ימין ב-RTL) */}
        <div className="cf-col" style={{ ...col, flex: '1 1 320px' }}>
          <div style={{ ...glass, padding: 22, display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
            <Tooltip text={TT.panelPuzzles} block><PanelHead icon={ICON.grid} title="חידות" kicker={activePuzzles + ' פעילות'} /></Tooltip>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, paddingLeft: 4, paddingRight: 4, paddingBottom: 4 }}>
              {PUZZLE_TYPES.map((p) => {
                const on = !!s.puzzleTypes[p.key]
                return (
                  <div key={p.key}>
                    <Tooltip text={TT_PUZZLE[p.key]} block>
                    <button className={'holo-button holo-button--staff' + (on ? ' is-selected' : '')} onClick={() => s.togglePuzzle(p.key)} style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 11, padding: '10px 12px' }}>
                      <span style={{ flex: 1, textAlign: 'right', fontSize: 13.5, fontWeight: 600 }}>{p.label}</span>
                      <span style={{ width: 20, height: 20, borderRadius: 6, display: 'grid', placeItems: 'center', background: on ? 'var(--color-surface)' : 'transparent', border: '2px solid ' + (on ? 'var(--color-surface)' : 'var(--color-ink)') }}>
                        {on && <svg width="13" height="13" viewBox="0 0 24 24" fill="none" style={{ stroke: 'var(--color-ink)' }} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12" /></svg>}
                      </span>
                    </button>
                    </Tooltip>
                    {on && (
                      <Tooltip text={TT.puzzleCount} block><div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '8px 12px 2px', justifyContent: 'flex-end' }}>
                        <span style={{ fontSize: 11.5, color: 'var(--color-muted)', marginLeft: 'auto' }}>כמות:</span>
                        {[1, 2, 3, 4, 5].map((n) => {
                          const sel = (s.puzzleCounts[p.key] ?? 1) === n
                          return (
                            <button key={n} className={'holo-button holo-button--staff holo-button--sm' + (sel ? ' is-selected' : '')} onClick={() => s.setPuzzleCount(p.key, n)} style={{ width: 28, height: 28, padding: 0, borderRadius: 8, fontSize: 12.5, fontWeight: 700, fontFamily: 'var(--font-mono)' }}>{n}</button>
                          )
                        })}
                      </div></Tooltip>
                    )}
                  </div>
                )
              })}

              {/* מבחן סיכום — אותו עיצוב ככל החידות (3-10 שאלות) */}
              {(() => {
                const on = !!s.puzzleTypes.finalQuiz
                const count = s.puzzleCounts.finalQuiz ?? 5
                return (
                  <div>
                    <Tooltip text={TT_PUZZLE.finalQuiz} block>
                    <button className={'holo-button holo-button--staff' + (on ? ' is-selected' : '')} onClick={() => { s.togglePuzzle('finalQuiz'); if (!on && (s.puzzleCounts.finalQuiz ?? 0) < 3) s.setPuzzleCount('finalQuiz', 5) }} style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 11, padding: '10px 12px' }}>
                      <span style={{ flex: 1, textAlign: 'right', fontSize: 13.5, fontWeight: 600 }}>מבחן סיכום</span>
                      <span style={{ width: 20, height: 20, borderRadius: 6, display: 'grid', placeItems: 'center', background: on ? 'var(--color-surface)' : 'transparent', border: '2px solid ' + (on ? 'var(--color-surface)' : 'var(--color-ink)') }}>
                        {on && <svg width="13" height="13" viewBox="0 0 24 24" fill="none" style={{ stroke: 'var(--color-ink)' }} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12" /></svg>}
                      </span>
                    </button>
                    </Tooltip>
                    {on && (
                      <>
                        <Tooltip text={TT.finalQuizCount} block><div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '8px 12px 2px', justifyContent: 'flex-end', flexWrap: 'wrap' }}>
                          <span style={{ fontSize: 11.5, color: 'var(--color-muted)', marginLeft: 'auto' }}>שאלות:</span>
                          {[3, 4, 5, 6, 7, 8, 9, 10].map((n) => (
                            <button key={n} className={'holo-button holo-button--staff holo-button--sm' + (count === n ? ' is-selected' : '')} onClick={() => s.setPuzzleCount('finalQuiz', n)} style={{ width: 28, height: 28, padding: 0, borderRadius: 8, fontSize: 12.5, fontWeight: 700, fontFamily: 'var(--font-mono)' }}>{n}</button>
                          ))}
                        </div></Tooltip>
                        <p style={{ fontSize: 11.5, marginTop: 6, paddingRight: 12, color: 'var(--color-muted)' }}><BrandIcon name="flag" size={12} style={{ marginLeft: 4 }} />בסצנת השיא ייווצר מבחן אינטגרטיבי של {count} שאלות</p>
                      </>
                    )}
                  </div>
                )
              })()}
            </div>
          </div>
        </div>

        {/* מרכז — סיכום → חלון תוכן → צור שיעור */}
        <div className="cf-col" style={{ ...col, flex: '2 1 440px' }}>
          {s.status === 'error' && (
            <div style={{ ...glass, padding: '16px 20px', background: 'var(--color-wrong-tint)', textAlign: 'center' }}>
              <p role="alert" style={{ color: 'var(--color-ink)' }}>{s.error}</p>
              {s.error === BILLING_TEXT.errNeedsPlan
                /* הניסיון נגמר ואין מנוי: במקום "נסה שוב", הדרך למסך המנוי */
                ? <button className="holo-button holo-button--staff" data-billing-link onClick={() => navigate('/billing')} style={{ marginTop: 10, padding: '8px 18px', fontWeight: 600 }}>{BILLING_TEXT.myPlanLink}</button>
                : <button className="holo-button holo-button--staff" onClick={() => s.generate()} style={{ marginTop: 10, padding: '8px 18px', fontWeight: 600 }}>נסה שוב <BrandIcon name="refresh" size={13} /></button>}
            </div>
          )}

          {/* שיעור ממוקד שנפתח מסיכום שיעור: ההערה גלויה לפני היצירה (המערכת שולחת שיעור לכיתה שלמה) */}
          {s.focusedNote && (
            <div role="note" data-focused-banner style={{ ...panelAi, padding: '12px 18px', fontSize: 14.5, lineHeight: 1.6 }}>
              <strong>שיעור ממוקד.</strong> {s.focusedNote}
            </div>
          )}

          {/* סיכום — chips */}
          <div style={{ ...glass, padding: '20px 24px' }}>
            <div style={{ textAlign: 'center', minWidth: 0 }}>
              <div style={{ fontSize: 26, fontWeight: 800, color: 'var(--color-machine-deep)', lineHeight: 1.1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{s.title || 'נושא השיעור'}</div>
              <div style={{ marginTop: 12, display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'center' }}>
                {(s.subjects.length > 0 ? s.subjects : s.subject ? [s.subject] : []).map((code) => (
                  <span key={code} style={chip}>{subjectName(code)}</span>
                ))}
                <span style={chip}>{simLabel}</span>
                <span style={chip}>{length} סצנות</span>
                <span style={chip}>{activePuzzles} סוגי חידות</span>
                <span style={chip}>שכבת {gradeLabel(s.writingLevel)}</span>
                <span style={chip}>{artLabel}</span>
                {s.puzzleTypes.itemUsage && <span style={chip}>מפתחות ודלתות ({s.puzzleCounts.itemUsage ?? 1})</span>}
              </div>
            </div>
          </div>

          {/* חלון תוכן — גדל למילוי הגובה; הכפתור שמתחתיו עושה את עמודת המרכז קצרה יותר */}
          <div style={{ ...glass, padding: 24, display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
            <div style={{ marginBottom: 16 }}>
              <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 8, marginBottom: 8 }}>
                <label style={{ ...fieldLabel, margin: 0 }}>
                  מקצועות <span style={{ color: 'var(--color-wrong)' }} aria-hidden>*</span>{' '}
                  <span style={{ fontWeight: 400, color: 'var(--color-muted)', fontSize: 11 }}>(אפשר לבחור יותר ממקצוע אחד — עד {MAX_LESSON_SUBJECTS})</span>
                </label>
                {s.subjects.length > 0 && (
                  <span style={{ fontSize: 11, color: 'var(--color-muted)', whiteSpace: 'nowrap' }}>
                    {s.subjects.length === 1 ? 'מקצוע 1 נבחר' : `${s.subjects.length} מקצועות נבחרו`}
                  </span>
                )}
              </div>
              <Tooltip text={TT.subject} block>
                <div role="group" aria-label="בחירת מקצועות לשיעור" style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: 6 }}>
                  {SUBJECTS.map((sub) => {
                    const on = s.subjects.includes(sub.code)
                    const tag = subjectTagColors(sub.code)
                    const atLimit = !on && s.subjects.length >= MAX_LESSON_SUBJECTS
                    return (
                      <button
                        key={sub.code}
                        type="button"
                        aria-pressed={on}
                        disabled={atLimit}
                        onClick={() => s.toggleSubject(sub.code)}
                        className="holo-button holo-button--staff holo-button--sm holo-button--subject"
                        style={{
                          padding: '4px 10px',
                          fontSize: 12.5,
                          fontWeight: 700,
                          opacity: atLimit ? 0.45 : 1,
                          ['--btn-fill' as string]: tag.bg,
                          ['--btn-ink' as string]: tag.fg,
                        }}
                      >
                        <span className="holo-subject-dot" aria-hidden="true" />
                        {sub.nameHe}
                      </button>
                    )
                  })}
                </div>
              </Tooltip>
            </div>
            <div style={{ marginBottom: 14 }}>
              <label style={fieldLabel}>נושא השיעור</label>
              <Tooltip text={TT.title} block>
                <input aria-label="נושא השיעור" required className="cf-in" style={inputBase} maxLength={LESSON_TITLE_MAX} value={s.title} onChange={(e) => s.set({ title: e.target.value })} placeholder="למשל: מסע אל מערכת השמש" />
              </Tooltip>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', marginBottom: 6 }}>
              <label style={{ ...fieldLabel, margin: 0 }}>תוכן הלימוד <span style={{ fontWeight: 400, color: 'var(--color-muted)', fontSize: 11 }}>(אופציונלי)</span></label>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="application/pdf,image/jpeg,image/png,image/webp"
                  onChange={(e) => { void handleSourceFile(e.target.files?.[0]) }}
                  style={{ display: 'none' }}
                />
                <Tooltip text="העלו PDF או צילום דף ספר לימוד — המערכת תחלץ ממנו אוטומטית נושא, תוכן ויעדי למידה">
                  <button
                    type="button"
                    className="holo-button holo-button--staff holo-button--sm"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={importingFile}
                    style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '5px 11px', fontSize: 12, fontWeight: 600 }}
                  >
                    {importingFile
                      ? <><span style={{ display: 'inline-flex', animation: 'cf-spin .8s linear infinite' }}><BrandIcon name="refresh" size={13} /></span> קורא קובץ…</>
                      : <>📄 PDF / צילום ספר</>}
                  </button>
                </Tooltip>
                <Tooltip text={TT.enhance}>
                <button type="button" className="holo-button holo-button--staff holo-button--sm" onClick={enhanceContent} disabled={enhancing} style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '5px 12px', fontSize: 12, fontWeight: 600 }}>
                  {enhancing ? <><span style={{ display: 'inline-flex', animation: 'cf-spin .8s linear infinite' }}><BrandIcon name="refresh" size={13} /></span> משפר…</> : <>שפר עם AI <BrandIcon name="spark" size={13} /></>}
                </button>
                </Tooltip>
              </div>
            </div>
            {importNote && (
              <p style={{ margin: '0 0 8px', fontSize: 12.5, fontWeight: 600, color: 'var(--color-right-deep)', background: 'var(--color-right-tint)', padding: '6px 10px', borderRadius: 8 }}>
                ✓ {importNote}
              </p>
            )}
            {importError && <p style={{ ...errorNote, marginBottom: 8 }}><BrandIcon name="alert" size={13} style={{ marginLeft: 4 }} />{importError}</p>}
            <Tooltip text={TT.curriculum} block>
              <textarea aria-label="תוכן הלימוד" className="cf-in" style={{ ...inputBase, marginBottom: 14, lineHeight: 1.55, minHeight: 110, flex: 1, resize: 'vertical' }} maxLength={LESSON_CONTENT_MAX} value={s.curriculum} onChange={(e) => s.set({ curriculum: e.target.value })} placeholder="תארו את חומר הלימוד: נושאים, מושגים, עובדות חשובות…" />
            </Tooltip>

            {enhanceError && <p style={{ ...errorNote, marginBottom: 10 }}><BrandIcon name="alert" size={13} style={{ marginLeft: 4 }} />{enhanceError}</p>}

            {/* השוואה — מקור מול גרסה משופרת */}
            {comparison && (
              <div style={{ marginBottom: 16 }}>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                  <div style={{ ...panelInner, padding: 12 }}>
                    <div style={{ fontSize: 11, fontWeight: 700, marginBottom: 6, color: 'var(--color-muted)' }}>הטקסט המקורי</div>
                    <p style={{ fontSize: 13, whiteSpace: 'pre-wrap', color: 'var(--color-muted)', maxHeight: '12rem', overflowY: 'auto' }}>{comparison.original}</p>
                  </div>
                  <div style={{ ...panelAi, borderRadius: 10, padding: 12 }}>
                    <div style={{ fontSize: 11, fontWeight: 700, marginBottom: 6, color: 'var(--color-machine-deep)' }}><BrandIcon name="spark" size={12} /> הגרסה המשופרת</div>
                    <p style={{ fontSize: 13, whiteSpace: 'pre-wrap', maxHeight: '12rem', overflowY: 'auto', color: 'var(--color-ink)' }}>{comparison.enhanced}</p>
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 10, marginTop: 12, flexWrap: 'wrap' }}>
                  <button className="holo-button holo-button--staff" onClick={() => { s.set({ curriculum: comparison.enhanced }); setComparison(null) }} style={{ padding: '9px 16px', fontWeight: 700 }}>השתמש בגרסה המשופרת <BrandIcon name="spark" size={13} /></button>
                  <button className="holo-button holo-button--staff" onClick={() => setComparison(null)} style={{ padding: '9px 16px', fontWeight: 600 }}>השאר את המקור</button>
                </div>
              </div>
            )}

            {/* יעדי למידה — כל אתגר יתויג ביעד שהוא בוחן; מזין את דיווח השליטה באנליטיקה */}
            <div>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
                <Tooltip text={TT.objectives}><label style={{ ...fieldLabel, margin: 0, display: 'inline-flex', alignItems: 'center', gap: 5 }}><BrandIcon name="target" size={14} style={{ color: 'var(--color-machine-deep)' }} /> יעדי למידה <span style={{ fontWeight: 400, color: 'var(--color-muted)', fontSize: 11 }}>(אופציונלי · מפעיל דיווח שליטה)</span></label></Tooltip>
                <Tooltip text={TT.extract}><button type="button" className="holo-button holo-button--staff holo-button--sm" onClick={extractObjectives} disabled={extractingObj} style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '5px 12px', fontSize: 12, fontWeight: 600 }}>
                  {extractingObj ? <><span style={{ display: 'inline-flex', animation: 'cf-spin .8s linear infinite' }}><BrandIcon name="refresh" size={13} /></span> מחלץ…</> : <>חלץ אוטומטית <BrandIcon name="spark" size={13} /></>}
                </button></Tooltip>
              </div>
              {objError && <p style={{ ...errorNote, marginBottom: 8 }}><BrandIcon name="alert" size={13} style={{ marginLeft: 4 }} />{objError}</p>}
              {s.objectives.length > 0 && (
                <div style={{ ...panelAi, borderRadius: 10, padding: 8, display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 8 }}>
                  {s.objectives.map((o, i) => (
                    <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <span style={{ fontSize: 11, color: 'var(--color-ink)', fontWeight: 700, width: 16, textAlign: 'center', flexShrink: 0 }}>{i + 1}</span>
                      <input
                        className="cf-in"
                        style={{ ...inputBase, marginBottom: 0, fontSize: 13, padding: '6px 9px' }}
                        value={o}
                        onChange={(e) => s.set({ objectives: s.objectives.map((x, j) => (j === i ? e.target.value : x)) })}
                        placeholder="התלמיד יסביר / יזהה / ישווה…"
                      />
                      <button type="button" className="holo-button holo-button--staff holo-button--sm" onClick={() => s.set({ objectives: s.objectives.filter((_, j) => j !== i) })} style={{ width: 28, height: 28, padding: 0, borderRadius: 8, fontSize: 14, flexShrink: 0 }}>✕</button>
                    </div>
                  ))}
                </div>
              )}
              {s.objectives.length < 8 && (
                <button type="button" className="holo-button holo-button--staff holo-button--sm" onClick={() => s.set({ objectives: [...s.objectives, ''] })} style={{ fontSize: 12.5 }}>+ הוסף יעד</button>
              )}
            </div>
          </div>

          {/* כפתור יצירה */}
          <Tooltip text={TT.generate} block>
          <button className="holo-button holo-button--staff holo-button--main" data-create-lesson onClick={() => canSubmit && s.generate()} disabled={!canSubmit} style={{ width: '100%', padding: 18, fontFamily: 'var(--font-display)', fontSize: 18, fontWeight: 700 }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 9, justifyContent: 'center' }}>
              <svg width="21" height="21" viewBox="0 0 24 24" fill="none" style={{ stroke: 'currentColor' }} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M5.6 18.4l2.1-2.1M16.3 7.7l2.1-2.1" /></svg>
              צור שיעור
            </span>
          </button>
          </Tooltip>
          {minLength > maxLength && (
            <FormNotice role="alert">נדרשות {minLength} סצנות. הפחיתו חידות או מפתחות כדי לעמוד במגבלה של {maxLength} סצנות.</FormNotice>
          )}
          {s.title.trim().length > 0 && s.subject === '' && (
            <FormNotice role="status">בחרו מקצוע כדי ליצור את השיעור.</FormNotice>
          )}
        </div>

        {/* התאמות (שמאל ב-RTL) */}
        <div className="cf-col" style={{ ...col, flex: '1 1 320px' }}>
          <div style={{ ...glass, padding: 22, display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
            <Tooltip text={TT.panelTuning} block><PanelHead icon={ICON.sliders} title="התאמות" kicker="TUNING" /></Tooltip>
            <Tooltip text={TT.length} block>
            <div style={{ marginBottom: 16 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 7 }}>
                <label style={{ ...fieldLabel, margin: 0 }}>אורך השיעור</label>
                <span style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--color-ink)' }}>{length} סצנות</span>
              </div>
              <NeonSlider label="אורך השיעור בסצנות" value={length} min={Math.min(minLength, maxLength)} max={maxLength} onChange={(n) => s.set({ questLength: n })} />
              <div style={{ ...micro, fontSize: 9.5, color: 'var(--color-muted)', marginTop: 7 }}>{Math.min(minLength, maxLength)} — {maxLength} סצנות</div>
              {minLength <= maxLength && s.questLength < minLength && (
                <FormNotice role="status">האורך הותאם ל־{minLength} סצנות כדי לכלול את כל המסלולים והחידות.</FormNotice>
              )}
            </div>
            </Tooltip>

            {/* שכבת גיל (שולט) — סליידר גרירה בשמות שכבה (גן→י"ג, רמות 4-17). מזיז את
                קושי החידות לאותה שכבה אוטומטית (הצמדה-מחדש בכל הזזה; מוחק עקיפה ידנית). */}
            <Tooltip text={TT.ageLevel} block>
            <div style={{ marginBottom: 16 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 7 }}>
                <label style={{ ...fieldLabel, margin: 0 }}>שכבת גיל</label>
                <span style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--color-ink)' }}>{gradeText(s.writingLevel)}</span>
              </div>
              <NeonSlider label="שכבת גיל" value={s.writingLevel} min={GRADE_LEVEL_MIN} max={GRADE_LEVEL_MAX}
                onChange={(lv) => s.set({ writingLevel: lv, puzzleDifficulty: lv })} />
            </div>
            </Tooltip>

            {/* קושי חידות (עוקב אך עצמאי) — אפשר להזיז לבד; הזזת שכבת הגיל מאפסת אותו חזרה. */}
            <Tooltip text={TT.difficulty} block>
            <div style={{ marginBottom: 20 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 7 }}>
                <label style={{ ...fieldLabel, margin: 0 }}>קושי חידות</label>
                <span style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--color-ink)' }}>{gradeText(s.puzzleDifficulty)}</span>
              </div>
              <NeonSlider label="קושי החידות" value={s.puzzleDifficulty} min={GRADE_LEVEL_MIN} max={GRADE_LEVEL_MAX}
                onChange={(lv) => s.set({ puzzleDifficulty: lv })} />
            </div>
            </Tooltip>

            <label style={fieldLabel}>סוג השיעור</label>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 9, marginBottom: 10 }}>
              {SIM_TYPES.map((t) => {
                const on = s.questType === t.key
                return (
                  <Tooltip key={t.key} text={TT_SIM[t.key]} block>
                  <button className={'holo-button holo-button--staff' + (on ? ' is-selected' : '')} onClick={() => s.set({ questType: t.key })} style={{ width: '100%', textAlign: 'center', padding: '12px 6px' }}>
                    <div style={{ display: 'flex', justifyContent: 'center' }}><HoloIcon name={t.key as HoloIconName} size={30} /></div>
                    <div style={{ fontSize: 13, fontWeight: 700, marginTop: 4 }}>{t.label}</div>
                    <div style={{ fontSize: 10, fontWeight: 400, opacity: 0.85, marginTop: 2 }}>{t.desc}</div>
                  </button>
                  </Tooltip>
                )
              })}
            </div>

            {/* מפתחות ודלתות — מבנה התקדמות של השיעור (איסוף מפתחות ופתיחת דלתות נעולות), חלק מ"סוג השיעור" */}
            <div style={{ marginBottom: 20 }}>
              <div style={{ ...panelInner, padding: '11px 13px', borderRadius: 12 }}>
                <Tooltip text={TT_PUZZLE.itemUsage} block>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <BrandIcon name="key" size={18} style={{ color: 'var(--color-machine-deep)', flexShrink: 0 }} />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: 13.5, fontWeight: 700, color: 'var(--color-ink)' }}>מפתחות ודלתות</div>
                      <div style={{ fontSize: 11, color: 'var(--color-muted)' }}>איסוף מפתחות לפתיחת שערים נעולים</div>
                    </div>
                    <Toggle on={!!s.puzzleTypes.itemUsage} onClick={() => s.togglePuzzle('itemUsage')} />
                  </div>
                </Tooltip>
                {keys > 0 && (
                  <div style={{ marginTop: 10, paddingTop: 10, borderTop: '1px solid var(--color-line)' }}>
                    <Tooltip text={TT.puzzleCount} block>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, justifyContent: 'flex-end' }}>
                        <span style={{ fontSize: 11.5, color: 'var(--color-muted)', marginLeft: 'auto' }}>כמות זוגות:</span>
                        {Array.from({ length: MAX_KEYS }, (_, i) => i + 1).map((n) => {
                          const sel = (s.puzzleCounts.itemUsage ?? 1) === n
                          return (
                            <button key={n} type="button" className={'holo-button holo-button--staff holo-button--sm' + (sel ? ' is-selected' : '')} onClick={() => s.setPuzzleCount('itemUsage', n)} style={{ width: 28, height: 28, padding: 0, borderRadius: 8, fontSize: 12.5, fontWeight: 700, fontFamily: 'var(--font-mono)' }}>{n}</button>
                          )
                        })}
                      </div>
                    </Tooltip>
                    <p style={{ fontSize: 11.5, margin: '6px 0 0', color: 'var(--color-muted)' }}>
                      שילוב של {sectionCount(keys) === 1 ? 'צומת אחד' : sectionCount(keys) + ' צמתים'} בין עמודי השיעור. בכל צומת דרך אחת למפתח הראשון ודרך לכל דלת. כל התחנות נדרשות לסיום.
                    </p>
                  </div>
                )}
              </div>
            </div>

            <label style={fieldLabel}>סגנון אמנותי</label>
            {/* תצוגה מקדימה: אותו נושא (ד"ר הולו במעבדה) בכל ששת הסגנונות — ההשוואה
               היא סגנון, לא תוכן. דסקטופ: תמונת hover; מגע: תמונה זעירה קבועה בכרטיס.
               התיאור הטקסטואלי נשמר כ-aria-label (נגישות — לא הוסר מהדף). */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8 }}>
              {ART_STYLES.map((a) => {
                const on = s.artStyle === a.key
                return (
                  <StylePreview key={a.key} styleKey={a.key} label={a.label} desc={TT_ART[a.key]}>
                  <button className={'holo-button holo-button--staff' + (on ? ' is-selected' : '')} onClick={() => s.set({ artStyle: a.key })} aria-label={`${a.label} — ${TT_ART[a.key] ?? ''}`} style={{ width: '100%', padding: '10px 4px', textAlign: 'center' }}>
                    {isCoarsePointer && (
                      <img src={STYLE_PREVIEW_SRC(a.key)} alt="" loading="lazy"
                        onError={(e) => { (e.target as HTMLImageElement).style.display = 'none' }}
                        style={{ width: '100%', aspectRatio: '3 / 2', objectFit: 'cover', borderRadius: 7, marginBottom: 5, display: 'block' }} />
                    )}
                    <div style={{ display: 'flex', justifyContent: 'center' }}><HoloIcon name={a.key as HoloIconName} size={26} /></div>
                    <div style={{ fontSize: 11, fontWeight: 600, marginTop: 5 }}>{a.label}</div>
                  </button>
                  </StylePreview>
                )
              })}
            </div>

          </div>
        </div>
      </div>
    </div>
  )
}

export default function CreationForm() {
  const status = useCreatorStore((st) => st.status)
  const genStage = useCreatorStore((st) => st.genStage)
  const imageProgress = useCreatorStore((st) => st.imageProgress)
  const title = useCreatorStore((st) => st.title)
  const classic = useCreatorStore((st) => st.questType === 'tour')
  const result = useCreatorStore((st) => st.result)

  if (status === 'generating') {
    return (
      <GeneratingScreen
        title={title}
        classic={classic}
        stage={genStage}
        imageProgress={imageProgress}
        onCancel={useCreatorStore.getState().cancelGeneration}
      />
    )
  }
  if (status === 'done' && result) return <QuestPreview />
  return <Studio />
}
