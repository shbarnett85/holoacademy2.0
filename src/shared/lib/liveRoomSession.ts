/* ── ניהול סשן תלמיד בחדר שיתוף מהיר (/join/:code) ──────────────────────────
   שומר פרטי הצטרפות זמניים (בלי חשבון ובלי PIN) ומדווח התקדמות וגבישים
   אל לוח המורה החי תוך כדי משחק ובסיום. */

const KEY = 'holo_live_room_participant'

export interface LiveRoomParticipantSession {
  participantId: string
  participantToken: string
  roomId: string
  code: string
  questId: string
  studentName: string
}

export function saveLiveRoomSession(s: LiveRoomParticipantSession): void {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(s))
  } catch { /* ignore */ }
}

export function getLiveRoomSession(questId?: string): LiveRoomParticipantSession | null {
  try {
    const raw = sessionStorage.getItem(KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<LiveRoomParticipantSession>
    if (!parsed.participantId || !parsed.participantToken || !parsed.questId) return null
    if (questId && parsed.questId !== questId) return null
    return parsed as LiveRoomParticipantSession
  } catch {
    return null
  }
}

export function clearLiveRoomSession(): void {
  try {
    sessionStorage.removeItem(KEY)
  } catch { /* ignore */ }
}

export function reportLiveRoomProgress(
  questId: string | undefined,
  update: { sceneIdx?: number; sceneTitle?: string; gems?: number; completed?: boolean },
): void {
  if (!questId) return
  const session = getLiveRoomSession(questId)
  if (!session) return
  void fetch(`/api/live-rooms/participant/${encodeURIComponent(session.participantId)}`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      'x-participant-token': session.participantToken,
    },
    body: JSON.stringify(update),
    keepalive: true,
  }).catch(() => {})
}
