import { useCallback, useEffect, useRef, useState } from 'react'
import { apiFetch, apiJson, ApiError } from '../../shared/lib/api'
import { glass, micro } from './studioStyles'
import { fieldStyle, modalBackdrop, progressFill, progressTrack } from '../../styles/ui'

interface ClassOption { id: string; gradeLabel: string; name: string }
interface StudentItem { id: string; name: string }
type Status = 'pending' | 'working' | 'done' | 'error'
interface Snapshot { textLevel: number; perPuzzleLevel?: Record<string, number> }

interface Props {
  questId: string
  questTitle: string
  onClose: () => void
}

/* הודעות שמתחלפות בזמן עיבוד תלמיד — מתאימות לסדר הפעולות בשרת */
const WORK_MSGS = ['טוען פרופיל…', 'מתאים רמת טקסט…', 'מכוון קושי חידות…', 'מגבש גרסה אישית…']

/* סימן המצב: ✓ בירוק רק על משטח לבן; בשורת שגיאה (רקע wrong-tint) ובשאר המצבים הסימן בדיו / בטקסט משני */
const statusColor = (s: Status) =>
  s === 'done' ? 'var(--color-correct)' : s === 'pending' ? 'var(--color-muted)' : 'var(--color-ink)'

export default function ExportVariantsModal({ questId, questTitle, onClose }: Props) {
  const [classes, setClasses] = useState<ClassOption[]>([])
  const [classId, setClassId] = useState('')
  const [students, setStudents] = useState<StudentItem[]>([])
  const [statuses, setStatuses] = useState<Record<string, Status>>({})
  const [snapshots, setSnapshots] = useState<Record<string, Snapshot>>({})
  const [phase, setPhase] = useState<'select' | 'running' | 'done'>('select')
  /* התקרה היומית התמלאה באמצע ההכנה: ההודעה מהשרת */
  const [limitMsg, setLimitMsg] = useState<string | null>(null)
  /* סיכום קיבוץ פרופילים ומקבול מהשרת (כמה פרופילים ייחודיים נוצרים בפועל מתוך הכיתה) */
  const [bucketInfo, setBucketInfo] = useState<{ uniqueBuckets: number; savedPercent: number } | null>(null)
  const [currentIdx, setCurrentIdx] = useState(-1)
  const [loadingStudents, setLoadingStudents] = useState(false)
  const [workMsgIdx, setWorkMsgIdx] = useState(0)
  const runningRef = useRef(false)
  const cancelledRef = useRef(false)
  const abortRef = useRef<AbortController | null>(null)

  useEffect(() => {
    apiJson<{ classes: ClassOption[] }>('/api/staff/classes')
      .then(r => setClasses(r.classes ?? []))
      .catch(() => {})
  }, [])

  useEffect(() => {
    if (!classId) { setStudents([]); return }
    setLoadingStudents(true)
    apiJson<{ students: StudentItem[] }>(`/api/staff/classes/${classId}/students`)
      .then(r => { setStudents(r.students ?? []); setLoadingStudents(false) })
      .catch(() => setLoadingStudents(false))
  }, [classId])

  /* הודעות מתחלפות בזמן עיבוד */
  useEffect(() => {
    if (phase !== 'running') return
    const t = setInterval(() => setWorkMsgIdx(p => (p + 1) % WORK_MSGS.length), 900)
    return () => clearInterval(t)
  }, [phase])

  const runForStudents = useCallback(async (list: StudentItem[]) => {
    if (!list.length) return
    runningRef.current = true
    cancelledRef.current = false
    setLimitMsg(null)
    setBucketInfo(null)
    setPhase('running')
    setStatuses(prev => {
      const next = { ...prev }
      for (const s of list) next[s.id] = 'pending'
      return next
    })

    /* נתיב מהיר: ייצוא כיתתי מקבילי + קיבוץ פרופילים + Explicit Context Cache ב-SSE */
    let usedBatch = false
    if (classId) {
      const ctl = new AbortController()
      abortRef.current = ctl
      try {
        const res = await apiFetch(`/api/quests/${questId}/variants/class`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ classId, studentIds: list.map(s => s.id) }),
          signal: ctl.signal,
        })
        if (res.ok && res.body) {
          usedBatch = true
          const reader = res.body.getReader()
          const decoder = new TextDecoder()
          let buffer = ''
          for (;;) {
            const { done, value } = await reader.read()
            if (done) break
            buffer += decoder.decode(value, { stream: true })
            const blocks = buffer.split('\n\n')
            buffer = blocks.pop() ?? ''
            for (const block of blocks) {
              const line = block.split('\n').find(l => l.startsWith('data: '))
              if (!line) continue
              const ev = JSON.parse(line.slice(6)) as {
                started?: boolean
                done?: boolean
                uniqueBuckets?: number
                savedPercent?: number
                studentId?: string
                status?: Status
                profileSnapshot?: Snapshot
                code?: string
                error?: string
              }
              if (ev.started && typeof ev.uniqueBuckets === 'number') {
                setBucketInfo({ uniqueBuckets: ev.uniqueBuckets, savedPercent: ev.savedPercent ?? 0 })
              }
              if (ev.studentId && ev.status) {
                const sid = ev.studentId
                const idx = students.findIndex(s => s.id === sid)
                if (ev.status === 'working' && idx >= 0) setCurrentIdx(idx)
                setStatuses(prev => ({ ...prev, [sid]: ev.status! }))
                if (ev.profileSnapshot) setSnapshots(prev => ({ ...prev, [sid]: ev.profileSnapshot! }))
                if (ev.status === 'error' && ev.code === 'DAILY_LIMIT' && ev.error) {
                  setLimitMsg(ev.error + ' תלמידים בלי גרסה אישית מקבלים את השיעור בגרסה הרגילה.')
                }
              }
            }
          }
        }
      } catch (e) {
        if (ctl.signal.aborted || cancelledRef.current) {
          usedBatch = true /* ביטול יזום של המשתמש — לא עוברים ל-fallback */
        }
      } finally {
        abortRef.current = null
      }
    }

    /* fallback סדרתי למקרה שנקודת הקצה הקבוצתית אינה זמינה */
    if (!usedBatch) {
      for (let i = 0; i < list.length; i++) {
        if (cancelledRef.current) break
        const student = list[i]
        const globalIdx = students.findIndex(s => s.id === student.id)
        setCurrentIdx(globalIdx)
        setWorkMsgIdx(0)
        setStatuses(prev => ({ ...prev, [student.id]: 'working' }))
        try {
          const res = await apiJson<{ ok: boolean; profileSnapshot?: Snapshot }>(
            `/api/quests/${questId}/variant`,
            { method: 'POST', body: JSON.stringify({ studentId: student.id }) },
          )
          setStatuses(prev => ({ ...prev, [student.id]: 'done' }))
          if (res.profileSnapshot) setSnapshots(prev => ({ ...prev, [student.id]: res.profileSnapshot! }))
        } catch (e) {
          if (e instanceof ApiError && e.code === 'DAILY_LIMIT') {
            setLimitMsg(e.message + ' תלמידים בלי גרסה אישית מקבלים את השיעור בגרסה הרגילה.')
          }
          setStatuses(prev => ({ ...prev, [student.id]: 'error' }))
        }
      }
    }

    setCurrentIdx(-1)
    runningRef.current = false
    setPhase('done')
  }, [students, questId, classId])

  const startExport = useCallback(() => runForStudents(students), [runForStudents, students])

  const retryFailed = useCallback(() => {
    const failed = students.filter(s => statuses[s.id] === 'error')
    runForStudents(failed)
  }, [runForStudents, students, statuses])

  const doneCount = Object.values(statuses).filter(s => s === 'done').length
  const errorCount = Object.values(statuses).filter(s => s === 'error').length
  const total = students.length
  const processed = doneCount + errorCount
  const pct = total > 0 ? Math.round(processed / total * 100) : 0

  /* בזמן ריצה — אין סגירה ב-overlay */
  const handleOverlayClick = () => { if (phase !== 'running') onClose() }

  const currentStudent = currentIdx >= 0 ? students[currentIdx] : null

  return (
    <div style={{ position: 'fixed', inset: 0, zIndex: 9000, ...modalBackdrop, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24 }}
      onClick={handleOverlayClick}>
      <div onClick={e => e.stopPropagation()}
        style={{ ...glass, maxWidth: 500, width: '100%', padding: 28, maxHeight: '88vh', display: 'flex', flexDirection: 'column', gap: 18 }}>

        {/* כותרת */}
        <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12 }}>
          <div>
            <div style={{ ...micro, fontSize: 9.5, marginBottom: 5 }}>ייצוא גרסאות אישיות</div>
            <div style={{ fontSize: 16, fontWeight: 700, color: 'var(--color-machine-deep)', maxWidth: 380, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{questTitle}</div>
          </div>
          {phase !== 'running' && (
            <button onClick={onClose} className="holo-button holo-button--staff holo-button--sm" style={{ fontSize: 20, lineHeight: 1, padding: '2px 9px', flexShrink: 0 }}>×</button>
          )}
        </div>

        {/* ── שלב בחירה ── */}
        {phase === 'select' && (
          <>
            <div>
              <label style={{ ...micro, fontSize: 10, display: 'block', marginBottom: 8 }}>בחר כיתה</label>
              <select value={classId} onChange={e => setClassId(e.target.value)}
                style={{ ...fieldStyle, width: '100%', padding: '10px 14px', fontSize: 14, outline: 'none', direction: 'rtl' }}>
                <option value="">— בחר כיתה —</option>
                {classes.map(c => <option key={c.id} value={c.id}>{c.gradeLabel}</option>)}
              </select>
            </div>

            {classId && (
              <div style={{ flex: 1, overflowY: 'auto', minHeight: 60, maxHeight: 300 }}>
                {loadingStudents ? (
                  <div style={{ color: 'var(--color-muted)', fontSize: 13, textAlign: 'center', padding: 16 }}>טוען תלמידים…</div>
                ) : students.length === 0 ? (
                  <div style={{ color: 'var(--color-muted)', fontSize: 13, textAlign: 'center', padding: 16 }}>אין תלמידים פעילים בכיתה זו</div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                    {students.map(s => (
                      <div key={s.id} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '7px 12px', borderRadius: 8, background: 'var(--color-surface)', border: '1px solid var(--color-line-strong)' }}>
                        <span style={{ fontSize: 15, color: 'var(--color-muted)' }}>○</span>
                        <span style={{ fontSize: 13.5, color: 'var(--color-ink)' }}>{s.name}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
              <button onClick={onClose} className="holo-button holo-button--staff" style={{ padding: '9px 18px', fontSize: 13 }}>ביטול</button>
              <button onClick={startExport} disabled={!classId || !students.length || loadingStudents} className="holo-button holo-button--staff"
                style={{ padding: '9px 20px', fontWeight: 700, cursor: (!classId || !students.length || loadingStudents) ? 'not-allowed' : 'pointer', fontSize: 13.5 }}>
                ✨ התחל ייצוא ({students.length} תלמידים)
              </button>
            </div>
          </>
        )}

        {/* ── שלב ריצה / סיום ── */}
        {(phase === 'running' || phase === 'done') && (
          <>
            {/* progress bar */}
            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 7 }}>
                <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--color-ink)' }}>
                  {phase === 'done'
                    ? errorCount > 0
                      ? `${doneCount} מוכנים ✓  •  ${errorCount} נכשל${errorCount > 1 ? 'ו' : ''} ✗`
                      : `✓ כל ${doneCount} הגרסאות מוכנות`
                    : `מכין שיעורים מותאמים… ${processed + 1}/${total}`}
                </span>
                <span style={{ fontSize: 12, color: 'var(--color-muted)' }}>{pct}%</span>
              </div>
              <div style={{ ...progressTrack, height: 12 }}>
                <div style={{ ...progressFill, transition: 'width .45s ease', width: `${pct}%` }} />
              </div>
              {bucketInfo && bucketInfo.uniqueBuckets > 0 && (
                <div style={{ marginTop: 7, fontSize: 12, fontWeight: 600, color: 'var(--color-machine-deep)', background: 'var(--color-machine-tint)', border: '1px solid var(--color-line-strong)', borderRadius: 8, padding: '5px 10px' }}>
                  ⚡ {total} תלמידים קובצו ל-{bucketInfo.uniqueBuckets} פרופילים ייחודיים{bucketInfo.savedPercent > 0 ? ` (חיסכון של ${bucketInfo.savedPercent}% בקריאות AI)` : ''} · עיבוד מקבילי פעיל
                </div>
              )}
            </div>

            {/* תלמיד נוכחי — המכונה מכינה גרסה */}
            {phase === 'running' && currentStudent && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 14, padding: '13px 16px', borderRadius: 12, background: 'var(--color-machine-tint)', border: '1px solid var(--color-line-strong)' }}>
                <span style={{ fontSize: 20, animation: 'holo-dot-pulse 1s infinite' }}>⚙</span>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 14.5, fontWeight: 700, color: 'var(--color-ink)' }}>
                    מכין ל{currentStudent.name}
                    <span style={{ fontWeight: 400, fontSize: 12, color: 'var(--color-muted)', marginRight: 6 }}>— תלמיד {(currentIdx + 1)}/{total}</span>
                  </div>
                  <div style={{ fontSize: 11.5, color: 'var(--color-muted)', marginTop: 3 }}>{WORK_MSGS[workMsgIdx]}</div>
                </div>
              </div>
            )}

            {/* רשימת תלמידים */}
            <div style={{ flex: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 3, maxHeight: 340 }}>
              {students.map((s, i) => {
                const st = statuses[s.id] ?? 'pending'
                const isCurrent = phase === 'running' && i === currentIdx
                const snap = snapshots[s.id]
                return (
                  <div key={s.id} style={{
                    display: 'flex', alignItems: 'center', gap: 10,
                    padding: '8px 13px', borderRadius: 9,
                    background: isCurrent ? 'var(--color-machine-tint)' : st === 'error' ? 'var(--color-wrong-tint)' : 'var(--color-surface)',
                    border: `1px solid ${isCurrent || st === 'done' || st === 'error' ? 'var(--color-line-strong)' : 'var(--color-line)'}`,
                    transition: 'all .22s ease',
                  }}>
                    {/* אייקון */}
                    <span style={{ fontSize: st === 'working' ? 13 : 15, minWidth: 18, textAlign: 'center', color: statusColor(st), fontWeight: st === 'done' ? 700 : 400 }}>
                      {st === 'done' ? '✓' : st === 'error' ? '✗' : st === 'working' ? '⚙' : '○'}
                    </span>
                    {/* שם */}
                    <span style={{ fontSize: 13, color: st === 'pending' && !isCurrent ? 'var(--color-muted)' : 'var(--color-ink)', fontWeight: isCurrent ? 700 : 400, minWidth: 0 }}>
                      {s.name}
                    </span>
                    {/* גנדר */}
                    {/* פרטי snapshot / שגיאה */}
                    <span style={{ marginRight: 'auto', fontSize: 11, color: st === 'error' ? 'var(--color-ink)' : 'var(--color-muted)', whiteSpace: 'nowrap' }}>
                      {st === 'done' && snap ? `רמה ${snap.textLevel}` : ''}
                      {st === 'error' ? 'שגיאה' : ''}
                      {st === 'working' ? WORK_MSGS[workMsgIdx] : ''}
                    </span>
                  </div>
                )
              })}
            </div>

            {/* כפתור ביטול בזמן ריצה */}
            {phase === 'running' && (
              <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                <button
                  onClick={() => { cancelledRef.current = true; abortRef.current?.abort() }}
                  className="holo-button holo-button--staff"
                  style={{ padding: '7px 16px', fontSize: 13 }}>
                  עצור
                </button>
              </div>
            )}

            {limitMsg && <p role="alert" style={{ margin: '0 0 10px', fontSize: 16, lineHeight: 1.5, color: 'var(--color-ink)' }}>{limitMsg}</p>}

            {/* כפתורי סיום */}
            {phase === 'done' && (
              <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', alignItems: 'center' }}>
                {errorCount > 0 && (
                  <button onClick={retryFailed} className="holo-button holo-button--staff"
                    style={{ padding: '9px 18px', fontSize: 13, fontWeight: 600 }}>
                    ↻ נסה שוב ({errorCount} נכשל{errorCount > 1 ? 'ו' : ''})
                  </button>
                )}
                <button onClick={onClose} className="holo-button holo-button--staff"
                  style={{ padding: '9px 22px', fontWeight: 700, fontSize: 14 }}>
                  סגור
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  )
}
