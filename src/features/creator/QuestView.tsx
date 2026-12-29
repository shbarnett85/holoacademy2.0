import { useEffect, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { apiFetch } from '../../shared/lib/api'
import { holoConfirm, holoAlert } from '../../shared/ui/dialog'
import QuestWorkspace, { hasAllSceneImages } from './QuestWorkspace'
import type { GeneratedQuest, HubInfo } from './creatorStore'

type Scene = GeneratedQuest['game_data']['scenes'][number]

type EndingScene = NonNullable<import('./creatorStore').GeneratedQuest['game_data']['endingGood']>

interface QuestDetails {
  id: string
  title: string
  created_at: string
  status: string
  game_data: { entrySceneId?: string; genMeta?: { hub?: HubInfo | null; warnings?: string[] }; factCheck?: GeneratedQuest['game_data']['factCheck']; scenes: Scene[]; cover?: { imagePrompt?: string; imageUrl?: string }; endingGood?: EndingScene; endingBad?: EndingScene; objectives?: { id: string; text: string }[]; readingScale?: number; lessonKind?: 'classic' } | null
}

/* מצב טיוטה מהספרייה — אותה סביבת עבודה כמו החלון שאחרי יצירה (QuestWorkspace) */
export default function QuestView() {
  const { questId } = useParams<{ questId: string }>()
  const navigate = useNavigate()
  const [quest, setQuest] = useState<QuestDetails | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [undoing, setUndoing] = useState(false)
  /* סנאפשוט ה-game_data כפי שהיה בטעינת העמוד — כל עריכה בעמוד הזה (שמירת סצנה,
     יצירת-תמונה-מחדש) כבר נשמרת מיידית לשרת ברגע שהיא נעשית (אין "טיוטה" ברמת
     העמוד) — לכן "בטל שינויים" צריך לכתוב את הסנאפשוט הזה בחזרה לשרת, לא רק
     לאפס state מקומי. נלכד פעם אחת בטעינה, לא מתעדכן אחר-כך. */
  const originalRef = useRef<QuestDetails['game_data'] | null>(null)
  const originalTitleRef = useRef<string | null>(null)

  useEffect(() => {
    if (!questId) return
    apiFetch(`/api/quests/${questId}`)
      .then(async (res) => {
        if (!res.ok) {
          const body = await res.json().catch(() => null)
          throw new Error(body?.error ?? 'שיעור לא נמצא')
        }
        return res.json()
      })
      .then((body) => {
        setQuest(body.quest)
        originalRef.current = body.quest.game_data ? JSON.parse(JSON.stringify(body.quest.game_data)) : null
        originalTitleRef.current = body.quest.title ?? null
      })
      .catch((e: Error) => setError(e.message))
  }, [questId])

  const gameDataDirty = !!quest?.game_data && !!originalRef.current && JSON.stringify(quest.game_data) !== JSON.stringify(originalRef.current)
  const titleDirty = !!quest && originalTitleRef.current !== null && quest.title !== originalTitleRef.current
  const dirty = gameDataDirty || titleDirty

  /* יציאה ללא שמירה — אם בוצעו שינויים, משחזר את הגרסה המקורית וחוזר לספרייה */
  async function exitWithoutSaving() {
    if (!quest || undoing) return
    if (!dirty) {
      navigate('/creator/library')
      return
    }
    if (!(await holoConfirm('לצאת ללא שמירה? כל השינויים שנעשו בשיעור מאז פתיחת העמוד יבוטלו והשיעור יחזור למצבו המקורי.', 'צא ללא שמירה', 'הישאר'))) return
    setUndoing(true)
    try {
      if (gameDataDirty && originalRef.current) {
        const res = await apiFetch(`/api/quests/${quest.id}/restore`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ gameData: originalRef.current }),
        })
        if (!res.ok) {
          const body = await res.json().catch(() => null)
          throw new Error(body?.error ?? 'שחזור השיעור נכשל')
        }
      }
      if (titleDirty && originalTitleRef.current !== null) {
        const res = await apiFetch(`/api/quests/${quest.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ title: originalTitleRef.current }),
        })
        if (!res.ok) {
          const body = await res.json().catch(() => null)
          throw new Error(body?.error ?? 'שחזור שם השיעור נכשל')
        }
      }
      navigate('/creator/library')
    } catch (e) {
      void holoAlert(e instanceof Error ? e.message : 'היציאה ללא שמירה נכשלה')
    } finally {
      setUndoing(false)
    }
  }

  /* בטל שינויים — משחזר את ה-game_data ושם השיעור המקוריים (מרגע טעינת העמוד) גם בשרת וגם ב-state המקומי */
  async function undoChanges() {
    if (!quest || !originalRef.current || undoing) return
    if (!(await holoConfirm('לבטל את כל השינויים שנעשו בשיעור זה מאז פתיחת העמוד? הפעולה תשחזר את הגרסה המקורית ותדרוס כל עריכה (כולל תמונות שנוצרו מחדש).', 'בטל שינויים', 'השאר'))) return
    setUndoing(true)
    try {
      if (gameDataDirty) {
        const res = await apiFetch(`/api/quests/${quest.id}/restore`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ gameData: originalRef.current }),
        })
        if (!res.ok) {
          const body = await res.json().catch(() => null)
          throw new Error(body?.error ?? 'שחזור נכשל')
        }
      }
      if (titleDirty && originalTitleRef.current !== null) {
        const res = await apiFetch(`/api/quests/${quest.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ title: originalTitleRef.current }),
        })
        if (!res.ok) {
          const body = await res.json().catch(() => null)
          throw new Error(body?.error ?? 'שחזור שם השיעור נכשל')
        }
      }
      setQuest((q) => (q ? { ...q, game_data: originalRef.current, title: originalTitleRef.current ?? q.title } : q))
    } catch (e) {
      void holoAlert(e instanceof Error ? e.message : 'שחזור נכשל')
    } finally {
      setUndoing(false)
    }
  }

  /* עריכת שם ההדמיה — נשמרת מיידית (PATCH /:id), בנפרד מ"בטל שינויים" (שנוגע רק ל-game_data) */
  async function saveTitle(newTitle: string) {
    if (!quest) return
    const res = await apiFetch(`/api/quests/${quest.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: newTitle }),
    })
    if (!res.ok) {
      const body = await res.json().catch(() => null)
      throw new Error(body?.error ?? 'עדכון השם נכשל')
    }
    setQuest((q) => (q ? { ...q, title: newTitle } : q))
  }

  /* עדכון סצנה ב-state המקומי */
  function patchScene(sceneId: string, patch: Partial<Scene>) {
    setQuest((q) =>
      q && q.game_data
        ? { ...q, game_data: { ...q.game_data, scenes: q.game_data.scenes.map((s) => (s.id === sceneId ? { ...s, ...patch } : s)) } }
        : q,
    )
  }

  /* עדכון סצנת סיום ב-state המקומי */
  function patchEnding(which: 'good' | 'bad', patch: Partial<EndingScene>) {
    setQuest((q) =>
      q && q.game_data
        ? { ...q, game_data: { ...q.game_data, ...(which === 'good' ? { endingGood: { ...q.game_data.endingGood, ...patch } as EndingScene } : { endingBad: { ...q.game_data.endingBad, ...patch } as EndingScene }) } }
        : q,
    )
  }

  if (error) {
    return (
      <div className="flex items-center justify-center min-h-screen p-6" style={{ background: 'var(--page-background)' }}>
        <div className="holo-panel holo-panel--staff max-w-sm w-full text-center" style={{ background: 'var(--color-wrong-tint)' }}>
          <p style={{ color: 'var(--color-ink)' }}>{error}</p>
          <button className="holo-button holo-button--staff mt-4" onClick={() => navigate('/creator/library')}>
            חזרה לספרייה
          </button>
        </div>
      </div>
    )
  }

  if (!quest) {
    return (
      <div className="flex items-center justify-center min-h-screen" style={{ background: 'var(--page-background)' }}>
        <span className="holo-text-glow text-xl">טוען…</span>
      </div>
    )
  }

  const scenes = quest.game_data?.scenes ?? []
  const endingGood = quest.game_data?.endingGood
  const endingBad = quest.game_data?.endingBad
  const check = quest.game_data?.factCheck
  const warnings = [...new Set([
    ...(check?.status === 'pending' ? ['בעת פתיחת השיעור בדיקת העובדות עדיין התבצעה. בדקו שוב לפני השיתוף.'] : []),
    ...(check?.error ? ['בדיקת העובדות לא הושלמה. יש לבדוק את התוכן לפני השיתוף.'] : []),
    ...(check?.warnings ?? []), ...(quest.game_data?.genMeta?.warnings ?? []),
  ].filter(w => typeof w === 'string' && w.trim()))]
  const statusLabel = quest.status === 'published' ? 'פורסם' : 'טיוטה'

  return (
    <QuestWorkspace
      questId={quest.id}
      title={quest.title}
      subtitle={`${new Date(quest.created_at).toLocaleDateString('he-IL')} · ${scenes.length} סצנות · ${statusLabel}`}
      scenes={scenes}
      warnings={warnings}
      classic={quest.game_data?.lessonKind === 'classic'}
      entrySceneId={quest.game_data?.entrySceneId}
      cover={quest.game_data?.cover}
      hub={quest.game_data?.genMeta?.hub}
      endingGood={endingGood}
      endingBad={endingBad}
      patchScene={patchScene}
      patchEnding={patchEnding}
      objectives={quest.game_data?.objectives}
      readingScale={quest.game_data?.readingScale}
      onTitleSave={saveTitle}
      workspaceActions={{
        onSave: () => navigate('/creator/library'),
        onRegenerate: () => navigate('/creator'),
        regenerateTooltip: 'מעבר למסך היצירה כדי ליצור שיעור חדש מאפס',
        onPlay: () => navigate(`/play/${quest.id}`),
        playDisabled: !hasAllSceneImages(scenes),
        onUndo: undoChanges,
        undoDisabled: !dirty || undoing,
        onExitWithoutSave: exitWithoutSaving,
        exitTooltip: 'יציאה לספריית השיעורים ללא שמירת השינויים שנעשו בעמוד זה',
      }}
    />
  )
}
