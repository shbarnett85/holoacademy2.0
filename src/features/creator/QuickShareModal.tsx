import { useCallback, useEffect, useState } from 'react'
import { apiJson } from '../../shared/lib/api'
import { glass } from './studioStyles'
import { modalBackdrop } from '../../styles/ui'

const BTN = 'holo-button holo-button--staff'
const BTN_SM = 'holo-button holo-button--staff holo-button--sm'

interface RoomInfo {
  id: string
  code: string
  questId?: string
  quest_id?: string
  title: string
  sceneCount?: number
  scene_count?: number
  isOpen?: boolean
  is_open?: boolean
  expiresAt?: string
  expires_at?: string
}

interface BoardParticipant {
  id: string
  name: string
  sceneIdx: number
  sceneTitle: string | null
  gems: number
  completed: boolean
  joinedAt: string
  lastSeenAt: string
  completedAt: string | null
}

interface BoardPayload {
  room: {
    id: string
    code: string
    questId: string
    title: string
    sceneCount: number
    isOpen: boolean
    expiresAt: string
  }
  summary: {
    joinedCount: number
    completedCount: number
    totalGems: number
  }
  participants: BoardParticipant[]
}

function formatCode(code: string): string {
  return code.length === 6 ? `${code.slice(0, 3)}-${code.slice(3)}` : code
}

/* מודאל שיתוף מהיר לכיתה:
   קישור קצר להעתקה (ל-Classroom / משו"ב / מייל) + קוד 6 ספרות להקלדה בחדר מחשבים + לוח חי בזמן אמת. */
export default function QuickShareModal({
  questId,
  questTitle,
  onClose,
}: {
  questId: string
  questTitle: string
  onClose: () => void
}) {
  const [roomId, setRoomId] = useState<string | null>(null)
  const [board, setBoard] = useState<BoardPayload | null>(null)
  const [loading, setLoading] = useState(true)
  const [busyAction, setBusyAction] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState<'link' | 'code' | null>(null)

  const openRoom = useCallback(async (forceNew = false) => {
    setLoading(true)
    setError(null)
    try {
      const res = await apiJson<{ room: RoomInfo }>('/api/live-rooms', {
        method: 'POST',
        body: JSON.stringify({ questId, forceNew }),
      })
      setRoomId(res.room.id)
      const b = await apiJson<BoardPayload>(`/api/live-rooms/${res.room.id}/board`)
      setBoard(b)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'יצירת קישור השיתוף נכשלה')
    } finally {
      setLoading(false)
    }
  }, [questId])

  useEffect(() => {
    void openRoom(false)
  }, [openRoom])

  /* רענון חי של לוח התלמידים כל 4 שניות כל עוד החדר פתוח */
  useEffect(() => {
    if (!roomId || !board?.room.isOpen) return
    const id = window.setInterval(() => {
      apiJson<BoardPayload>(`/api/live-rooms/${roomId}/board`)
        .then(setBoard)
        .catch(() => {})
    }, 4000)
    return () => window.clearInterval(id)
  }, [roomId, board?.room.isOpen])

  async function closeRoom() {
    if (!roomId || busyAction) return
    setBusyAction(true)
    try {
      await apiJson(`/api/live-rooms/${roomId}/close`, { method: 'POST' })
      const b = await apiJson<BoardPayload>(`/api/live-rooms/${roomId}/board`)
      setBoard(b)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'סגירת הקישור נכשלה')
    } finally {
      setBusyAction(false)
    }
  }

  function copyText(text: string, kind: 'link' | 'code') {
    void navigator.clipboard?.writeText(text).then(() => {
      setCopied(kind)
      window.setTimeout(() => setCopied((c) => (c === kind ? null : c)), 1800)
    }).catch(() => {})
  }

  const code = board?.room.code ?? ''
  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://holoacademy.ai'
  const joinUrl = code ? `${origin}/join/${code}` : ''
  const mailHref = code
    ? `mailto:?subject=${encodeURIComponent(`שיעור ב-HoloAcademy: ${questTitle}`)}&body=${encodeURIComponent(
        `שלום,\nמוזמנים להיכנס לשיעור "${questTitle}":\n${joinUrl}\n\nאו להיכנס אל ${origin}/join ולהזין את הקוד: ${formatCode(code)}\n(ללא צורך בחשבון או בסיסמה — כותבים רק שם פרטי ומתחילים!)`,
      )}`
    : '#'

  return (
    <div
      dir="rtl"
      onClick={onClose}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 85,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 16,
        ...modalBackdrop,
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          ...glass,
          width: 'min(640px, 100%)',
          maxHeight: '90vh',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
        }}
      >
        {/* כותרת */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '20px 24px 8px', flexShrink: 0 }}>
          <div style={{ flex: 1 }}>
            <div style={{ fontSize: 18, fontWeight: 800, color: 'var(--color-machine-deep)' }}>
              🚀 שיתוף מהיר לכיתה
            </div>
            <div style={{ fontSize: 12.5, color: 'var(--color-muted)', marginTop: 2 }}>{questTitle}</div>
          </div>
          <button type="button" onClick={onClose} className={BTN_SM} style={{ fontSize: 17, lineHeight: 1, padding: '4px 10px' }}>
            ✕
          </button>
        </div>

        <div style={{ padding: '12px 24px 22px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 16 }}>
          {loading && !board && (
            <div style={{ textAlign: 'center', padding: '28px 0', color: 'var(--color-muted)', fontSize: 14 }}>
              מכין קישור וקוד הצטרפות…
            </div>
          )}

          {error && (
            <div
              role="alert"
              style={{
                padding: '10px 14px',
                borderRadius: 12,
                background: 'var(--color-wrong-tint)',
                color: 'var(--color-wrong)',
                border: '1px solid var(--color-wrong)',
                fontSize: 13.5,
                fontWeight: 600,
              }}
            >
              {error}
            </div>
          )}

          {board && (
            <>
              {/* כרטיס קישור + קוד 6 ספרות */}
              <div
                style={{
                  background: 'var(--color-machine-tint)',
                  border: '1.5px solid var(--color-machine-deep)',
                  borderRadius: 16,
                  padding: '16px 18px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 14,
                }}
              >
                <div style={{ fontSize: 13, color: 'var(--color-ink)', lineHeight: 1.55 }}>
                  העתיקו את הקישור ל-<strong>Google Classroom, משו״ב, וובטופ או מייל</strong> — או כתבו על הלוח את קוד 6 הספרות לחדר המחשבים. התלמידים מקלידים רק שם פרטי, בלי חשבון ובלי טלפונים.
                </div>

                {/* שורת קישור ישיר */}
                <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                  <div
                    dir="ltr"
                    style={{
                      flex: '1 1 220px',
                      padding: '9px 12px',
                      borderRadius: 10,
                      background: 'var(--color-surface)',
                      border: '1px solid var(--color-line-strong)',
                      fontFamily: 'var(--font-mono)',
                      fontSize: 13.5,
                      color: 'var(--color-ink)',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {joinUrl}
                  </div>
                  <button
                    type="button"
                    onClick={() => copyText(joinUrl, 'link')}
                    className={BTN}
                    style={{ padding: '8px 14px', fontSize: 13, fontWeight: 700 }}
                  >
                    {copied === 'link' ? '✓ הקישור הועתק' : '📋 העתק קישור'}
                  </button>
                  <a
                    href={mailHref}
                    className={BTN}
                    style={{ padding: '8px 14px', fontSize: 13, fontWeight: 700, textDecoration: 'none' }}
                  >
                    ✉️ שלח במייל
                  </a>
                </div>

                {/* שורת קוד 6 ספרות ללוח */}
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    flexWrap: 'wrap',
                    gap: 10,
                    paddingTop: 10,
                    borderTop: '1px solid var(--color-line)',
                  }}
                >
                  <div>
                    <div style={{ fontSize: 12, color: 'var(--color-muted)', fontWeight: 600 }}>
                      קוד להקלדה ב-<span dir="ltr">{origin.replace(/^https?:\/\//, '')}/join</span>:
                    </div>
                    <div
                      dir="ltr"
                      style={{
                        fontFamily: 'var(--font-mono)',
                        fontSize: 28,
                        fontWeight: 900,
                        letterSpacing: '.14em',
                        color: 'var(--color-machine-deep)',
                        lineHeight: 1.2,
                        marginTop: 2,
                      }}
                    >
                      {formatCode(code)}
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                    <button
                      type="button"
                      onClick={() => copyText(code, 'code')}
                      className={BTN_SM}
                      style={{ padding: '6px 12px', fontSize: 12.5, fontWeight: 700 }}
                    >
                      {copied === 'code' ? '✓ הועתק' : 'העתק קוד'}
                    </button>
                    {!board.room.isOpen && (
                      <span
                        style={{
                          padding: '4px 10px',
                          borderRadius: 999,
                          fontSize: 12,
                          fontWeight: 700,
                          background: 'var(--color-wrong-tint)',
                          color: 'var(--color-wrong)',
                        }}
                      >
                        הקישור סגור
                      </span>
                    )}
                  </div>
                </div>
              </div>

              {/* מדדי כיתה חיים */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 10 }}>
                <div style={{ padding: '10px 12px', borderRadius: 12, background: 'var(--color-surface)', border: '1px solid var(--color-line)', textAlign: 'center' }}>
                  <div style={{ fontSize: 11.5, color: 'var(--color-muted)', fontWeight: 600 }}>הצטרפו</div>
                  <div style={{ fontSize: 22, fontWeight: 800, color: 'var(--color-ink)' }}>{board.summary.joinedCount}</div>
                </div>
                <div style={{ padding: '10px 12px', borderRadius: 12, background: 'var(--color-surface)', border: '1px solid var(--color-line)', textAlign: 'center' }}>
                  <div style={{ fontSize: 11.5, color: 'var(--color-muted)', fontWeight: 600 }}>סיימו</div>
                  <div style={{ fontSize: 22, fontWeight: 800, color: 'var(--color-right-deep)' }}>{board.summary.completedCount}</div>
                </div>
                <div style={{ padding: '10px 12px', borderRadius: 12, background: 'var(--color-surface)', border: '1px solid var(--color-line)', textAlign: 'center' }}>
                  <div style={{ fontSize: 11.5, color: 'var(--color-muted)', fontWeight: 600 }}>גבישי כיתה</div>
                  <div style={{ fontSize: 22, fontWeight: 800, color: 'var(--color-machine-deep)' }}>💎 {board.summary.totalGems}</div>
                </div>
              </div>

              {/* רשימת תלמידים חיה */}
              <div
                style={{
                  border: '1px solid var(--color-line)',
                  borderRadius: 14,
                  background: 'var(--color-surface)',
                  overflow: 'hidden',
                }}
              >
                <div
                  style={{
                    padding: '10px 14px',
                    borderBottom: '1px solid var(--color-line)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    fontSize: 13,
                    fontWeight: 700,
                    color: 'var(--color-ink)',
                  }}
                >
                  <span>לוח תלמידים חי</span>
                  <span style={{ fontSize: 11.5, fontWeight: 500, color: 'var(--color-muted)' }}>
                    {board.room.isOpen ? 'מתעדכן אוטומטית כל 4 שניות' : 'החדר נסגר'}
                  </span>
                </div>

                {board.participants.length === 0 ? (
                  <div style={{ padding: '22px 16px', textAlign: 'center', fontSize: 13.5, color: 'var(--color-muted)' }}>
                    ממתין לתלמיד הראשון שייכנס דרך הקישור או הקוד…
                  </div>
                ) : (
                  <div style={{ maxHeight: 240, overflowY: 'auto' }}>
                    {board.participants.map((p) => (
                      <div
                        key={p.id}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 10,
                          padding: '9px 14px',
                          borderBottom: '1px solid var(--color-line)',
                          fontSize: 13.5,
                        }}
                      >
                        <div style={{ fontWeight: 700, color: 'var(--color-ink)' }}>{p.name}</div>
                        <div style={{ flex: 1, fontSize: 12.5, color: 'var(--color-muted)', textAlign: 'center' }}>
                          {p.completed
                            ? '✓ סיים/ה את השיעור'
                            : p.sceneIdx > 0
                              ? `עמוד ${p.sceneIdx} מתוך ${board.room.sceneCount}${p.sceneTitle ? ` · ${p.sceneTitle}` : ''}`
                              : 'נכנס/ה לשיעור'}
                        </div>
                        <div style={{ fontWeight: 700, color: 'var(--color-machine-deep)', minWidth: 48, textAlign: 'left' }}>
                          💎 {p.gems}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* פעולות תחתונות */}
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button
                    type="button"
                    disabled={loading || busyAction}
                    onClick={() => openRoom(true)}
                    className={BTN_SM}
                    style={{ padding: '7px 12px', fontSize: 12.5, fontWeight: 700 }}
                  >
                    🔄 קוד חדש לכיתה אחרת
                  </button>
                  {board.room.isOpen && (
                    <button
                      type="button"
                      disabled={busyAction}
                      onClick={closeRoom}
                      className={BTN_SM}
                      style={{ padding: '7px 12px', fontSize: 12.5, fontWeight: 700, color: 'var(--color-wrong)' }}
                    >
                      🔒 סגור קישור
                    </button>
                  )}
                </div>
                <button type="button" onClick={onClose} className={BTN} style={{ padding: '7px 18px', fontSize: 13.5, fontWeight: 700 }}>
                  סיום
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  )
}
