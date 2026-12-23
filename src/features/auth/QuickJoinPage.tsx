import { useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import EntryShell, { EntryLogo } from '../../shared/ui/EntryShell'
import EntryClose from '../../shared/ui/EntryClose'
import { fieldStyle, panelStudent } from '../../styles/ui'
import { saveLiveRoomSession } from '../../shared/lib/liveRoomSession'

const PANEL_MARGIN = '2px 8px 8px 2px'

interface RoomLookup {
  roomId: string
  code: string
  questId: string
  title: string
  sceneCount: number
}

function normalizeCode(v: string): string {
  return v.replace(/\D/g, '').slice(0, 6)
}

function formatCode(code: string): string {
  return code.length === 6 ? `${code.slice(0, 3)}-${code.slice(3)}` : code
}

/* כניסה מהירה לשיעור דרך לינק קצר (/join/:code) או הקלדת קוד 6 ספרות (/join) —
   בלי QR, בלי חשבון ובלי PIN. מותאם לחדרי מחשבים, כרומבוקים, משו"ב, Classroom ומייל. */
export default function QuickJoinPage() {
  const { code: urlCode } = useParams<{ code?: string }>()
  const navigate = useNavigate()

  const [codeInput, setCodeInput] = useState(() => normalizeCode(urlCode ?? ''))
  const [room, setRoom] = useState<RoomLookup | null>(null)
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function lookupCode(raw: string) {
    const clean = normalizeCode(raw)
    if (clean.length !== 6) {
      setError('הזינו קוד בן 6 ספרות שקיבלתם מהמורה')
      return
    }
    setBusy(true)
    setError(null)
    try {
      const res = await fetch(`/api/live-rooms/code/${clean}`)
      const body = (await res.json().catch(() => null)) as (RoomLookup & { error?: string }) | null
      if (!res.ok || !body?.roomId) {
        throw new Error(body?.error ?? 'קוד השיעור לא נמצא')
      }
      setRoom(body)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'לא הצלחנו למצוא את השיעור')
    } finally {
      setBusy(false)
    }
  }

  useEffect(() => {
    if (urlCode && normalizeCode(urlCode).length === 6) {
      void lookupCode(urlCode)
    }
  }, [urlCode])

  async function joinRoom() {
    if (!room || busy) return
    const trimmed = name.trim()
    if (trimmed.length < 2) {
      setError('כתבו את השם שלכם (לפחות 2 אותיות)')
      return
    }
    setBusy(true)
    setError(null)
    try {
      const res = await fetch(`/api/live-rooms/code/${room.code}/join`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ studentName: trimmed }),
      })
      const body = (await res.json().catch(() => null)) as {
        participantId?: string
        participantToken?: string
        roomId?: string
        code?: string
        questId?: string
        studentName?: string
        error?: string
      } | null
      if (!res.ok || !body?.participantId || !body.participantToken || !body.questId) {
        throw new Error(body?.error ?? 'ההצטרפות לשיעור נכשלה')
      }
      saveLiveRoomSession({
        participantId: body.participantId,
        participantToken: body.participantToken,
        roomId: body.roomId ?? room.roomId,
        code: body.code ?? room.code,
        questId: body.questId,
        studentName: body.studentName ?? trimmed,
      })
      navigate(`/play/${body.questId}`)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'ההצטרפות נכשלה — נסו שוב')
    } finally {
      setBusy(false)
    }
  }

  return (
    <EntryShell onClose={() => navigate('/')}>
      <div
        dir="rtl"
        className="entry-panel"
        style={{
          ...panelStudent,
          borderRadius: 20,
          margin: PANEL_MARGIN,
          padding: '36px 38px',
          width: 'min(390px, 92vw)',
          textAlign: 'center',
        }}
      >
        <EntryClose onClose={() => navigate('/')} />
        <EntryLogo />

        {!room ? (
          <>
            <div style={{ fontSize: 22, fontWeight: 800, color: 'var(--color-machine-deep)', marginBottom: 6 }}>
              הצטרפות לשיעור
            </div>
            <div style={{ fontSize: 14, color: 'var(--color-muted)', marginBottom: 22, lineHeight: 1.6 }}>
              הזינו את קוד 6 הספרות שקיבלתם מהמורה
            </div>
            <input
              autoFocus
              aria-label="קוד שיעור בן שש ספרות"
              value={codeInput}
              onChange={(e) => { setCodeInput(normalizeCode(e.target.value)); setError(null) }}
              onKeyDown={(e) => e.key === 'Enter' && lookupCode(codeInput)}
              placeholder="למשל: 482915"
              inputMode="numeric"
              maxLength={7}
              dir="ltr"
              style={{
                width: '100%',
                boxSizing: 'border-box',
                ...fieldStyle,
                borderRadius: 12,
                padding: '14px 18px',
                fontSize: 24,
                fontWeight: 800,
                fontFamily: 'var(--font-mono)',
                textAlign: 'center',
                letterSpacing: '.18em',
              }}
            />
            {error && (
              <div role="alert" style={{ marginTop: 12, fontSize: 13.5, fontWeight: 700, color: 'var(--color-wrong)' }}>
                {error}
              </div>
            )}
            <button
              type="button"
              onClick={() => lookupCode(codeInput)}
              disabled={busy || codeInput.length !== 6}
              className="holo-button"
              style={{
                width: '100%',
                marginTop: 20,
                padding: '12px',
                borderRadius: 11,
                fontFamily: 'var(--font-display)',
                fontSize: 16,
                fontWeight: 700,
              }}
            >
              {busy ? 'בודק קוד…' : 'המשך ←'}
            </button>
          </>
        ) : (
          <>
            <div
              style={{
                display: 'inline-block',
                padding: '3px 10px',
                borderRadius: 999,
                background: 'var(--color-machine-tint)',
                color: 'var(--color-machine-deep)',
                fontFamily: 'var(--font-mono)',
                fontSize: 12,
                fontWeight: 700,
                letterSpacing: '.1em',
                marginBottom: 10,
              }}
              dir="ltr"
            >
              #{formatCode(room.code)}
            </div>
            <div style={{ fontSize: 21, fontWeight: 800, color: 'var(--color-ink)', marginBottom: 6, lineHeight: 1.35 }}>
              {room.title}
            </div>
            <div style={{ fontSize: 14, color: 'var(--color-muted)', marginBottom: 22 }}>
              כתבו את השם שלכם והתחילו את השיעור
            </div>
            <input
              autoFocus
              value={name}
              onChange={(e) => { setName(e.target.value); setError(null) }}
              onKeyDown={(e) => e.key === 'Enter' && joinRoom()}
              placeholder="השם הפרטי שלכם"
              maxLength={30}
              style={{
                width: '100%',
                boxSizing: 'border-box',
                ...fieldStyle,
                borderRadius: 12,
                padding: '13px 16px',
                fontSize: 18,
                fontWeight: 700,
                textAlign: 'center',
              }}
            />
            {error && (
              <div role="alert" style={{ marginTop: 12, fontSize: 13.5, fontWeight: 700, color: 'var(--color-wrong)' }}>
                {error}
              </div>
            )}
            <button
              type="button"
              onClick={joinRoom}
              disabled={busy || name.trim().length < 2}
              className="holo-button holo-button--main"
              style={{
                width: '100%',
                marginTop: 20,
                padding: '12px',
                borderRadius: 11,
                fontFamily: 'var(--font-display)',
                fontSize: 16,
                fontWeight: 800,
              }}
            >
              {busy ? 'נכנסים…' : 'התחילו את השיעור ←'}
            </button>
          </>
        )}
      </div>
    </EntryShell>
  )
}
