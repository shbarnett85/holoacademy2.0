import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { apiFetch } from '../../shared/lib/api'
import { useEscToClose } from '../../shared/ui/useModalA11y'
import { analyzeReachability } from '../../shared/lib/branchRules'
import { ART_STYLES, type GeneratedQuest, type HubInfo } from './creatorStore'
import SceneCards from './SceneCards'
import SceneEditModal from './SceneEditModal'
import DrHoloEmblem from '../../shared/ui/DrHoloEmblem'
import Tooltip from '../../shared/ui/Tooltip'
import { Icon } from '../teacherUi/icons'
import { fieldStyle as fieldBase, modalBackdrop, panelStaff, panelWrong, progressFill, progressTrack } from '../../styles/ui'
import { BidiText } from '../../shared/ui/MathText'

type Scene = GeneratedQuest['game_data']['scenes'][number]
type EndingScene = NonNullable<GeneratedQuest['game_data']['endingGood']>

/* מוסיף פרמטר cache-bust ל-URL תמונה שזה עתה נוצרה-מחדש, כדי שהדפדפן יטען את החדשה
   ולא יציג העתק ישן מהמטמון (Cloudinary מחזיר אותו public_id). מקומי לתצוגה בלבד. */
function bustCache(url: string): string {
  if (!url) return url
  return url + (url.includes('?') ? '&' : '?') + 'r=' + Date.now()
}

interface ImageProgress {
  completed: number
  total: number
  running: boolean
}

interface Props {
  questId: string
  title: string
  subtitle?: ReactNode
  scenes: Scene[]
  entrySceneId?: string
  /* תמונת העטיפה של השיעור, כפי שנשמרה; מה שנוצר במסך הזה מוצג מיד (state מקומי) */
  cover?: { imagePrompt?: string; imageUrl?: string }
  endingGood?: EndingScene
  /* שיעור קלאסי (game_data.lessonKind): בלי סיפור */
  classic?: boolean
  endingBad?: EndingScene
  /* מפת הצמתים נשמרת גם בפתיחה חוזרת מהספרייה */
  warnings?: string[]
  hub?: HubInfo | null
  /* עדכון סצנה במקור הנתונים של ההורה (store או state מקומי) */
  patchScene: (sceneId: string, patch: Partial<Scene>) => void
  patchEnding?: (which: 'good' | 'bad', patch: Partial<EndingScene>) => void
  /* כפתורי פעולה ייעודיים להקשר (צור מחדש, בטל שינויים, שמירה, נסה שיעור) */
  workspaceActions?: WorkspaceActionProps
  /* עריכת שם ההדמיה — אופציונלי (רק בדף העריכה, QuestView; לא ב-QuestPreview שאחרי יצירה) */
  onTitleSave?: (newTitle: string) => Promise<void> | void
  /* יעדי הלמידה של ההדמיה — לבורר התיוג במודאל עריכת הסצנה */
  objectives?: { id: string; text: string }[]
  /* רמת הטקסט של ההדמיה (game_data.readingScale) — שכבת הגיל לבדיקת אורך הטקסט בעורך */
  readingScale?: number | null
}

/* האם לכל העמודים שזקוקים לתמונה יש תמונה (הסצנה הראשונה היא המעבדה הקבועה, חוץ מפאזל החלפה) */
export function hasAllSceneImages(scenes: { imageUrl?: string; puzzle?: { type?: string } }[]): boolean {
  if (scenes.length === 0) return false
  return scenes.every((s, idx) => (idx === 0 && s.puzzle?.type !== 'tileSwap') || !!s.imageUrl)
}

/* כפתור פעולה בעמודי הטיוטות. play הוא הכפתור הראשי של המסך (כתום כשכל התמונות מוכנות, אפור כשמנוטרל).
   משותף ל-QuestPreview ו-QuestView. עטוף ב-Tooltip להסבר בריחוף (גם כשהכפתור מנוטרל). */
export function WsButton({ variant, icon, children, onClick, disabled, tooltip }: {
  variant: 'primary' | 'ghost' | 'play'; icon: ReactNode; children: ReactNode; onClick: () => void; disabled?: boolean; tooltip?: string
}) {
  const style: React.CSSProperties = {
    display: 'flex', alignItems: 'center', gap: 9, padding: '11px 22px', cursor: disabled ? 'not-allowed' : 'pointer',
    fontFamily: 'var(--font-display)', fontSize: 14.5, fontWeight: 700, whiteSpace: 'nowrap',
  }
  const cls = variant === 'play' ? 'holo-button holo-button--staff holo-button--main' : 'holo-button holo-button--staff'
  const btn = (
    <button className={cls} onClick={disabled ? undefined : onClick} disabled={disabled} style={style}>{icon}{children}</button>
  )
  return tooltip ? <Tooltip text={tooltip} block>{btn}</Tooltip> : btn
}

/* אייקוני קו לכפתורי הפעולה */
export const WsIcons = {
  check: <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12" /></svg>,
  refresh: <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M3 12a9 9 0 0 1 15-6.7L21 8" /><path d="M21 3v5h-5" /><path d="M21 12a9 9 0 0 1-15 6.7L3 16" /><path d="M3 21v-5h5" /></svg>,
  play: <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" stroke="none"><path d="M16 5v14L5 12z" /></svg>,
  undo: <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M9 14 4 9l5-5" /><path d="M4 9h11a5 5 0 0 1 5 5v1a5 5 0 0 1-5 5H9" /></svg>,
  exit: <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ transform: 'rotate(180deg)' }}><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" /><polyline points="16 17 21 12 16 7" /><line x1="21" y1="12" x2="9" y2="12" /></svg>,
}

/* פעולות השיעור שמועברות מ-QuestPreview ו-QuestView כדי שסדר הכפתורים וההסברים יישארו אחידים */
export interface WorkspaceActionProps {
  onSave: () => void
  onRegenerate: () => void
  regenerateTooltip?: string
  onPlay: () => void
  playDisabled?: boolean
  onUndo?: () => void
  undoDisabled?: boolean
  onExitWithoutSave?: () => void | Promise<void>
  exitTooltip?: string
}

const micro: React.CSSProperties = { fontFamily: 'var(--font-mono)', fontSize: 10, letterSpacing: '.2em', textTransform: 'uppercase' }
const fieldStyle: React.CSSProperties = {
  ...fieldBase, width: '100%',
  padding: '0.6rem 0.8rem', fontSize: '0.95rem', resize: 'vertical' as const,
}
const labelStyle: React.CSSProperties = { display: 'block', marginBottom: '0.4rem', fontSize: '0.85rem', fontWeight: 700, color: 'var(--color-machine-deep)' }
/* כפתור סגירה (✕) בחלון קופץ */
const closeBtn: React.CSSProperties = { width: 36, height: 36, padding: 0, display: 'grid', placeItems: 'center', flexShrink: 0, fontSize: '1rem' }

/* המזהה של תמונת העטיפה בנתיבי התמונות של השרת (היא אינה סצנה) */
const COVER_ID = '__cover__'

/* הכותרת של מסך סיום לפי סוג השיעור: בשיעור קלאסי (game_data.lessonKind) אין סיפור שנסגר */
const endingLabel = (good: boolean, classic: boolean): string =>
  classic ? (good ? 'השיעור הושלם' : 'נשאר עוד מה לגלות') : good ? 'הסיפור נסגר' : 'הסיפור נשאר פתוח'

function EndingCard({ which, ending, classic, onEdit }: {
  which: 'good' | 'bad'; ending: EndingScene; classic: boolean
  onEdit: () => void
}) {
  const good = which === 'good'
  return (
    <div
      onClick={onEdit}
      style={{
        ...panelStaff,
        minWidth: 0, display: 'flex', flexDirection: 'column', padding: '16px 20px', cursor: 'pointer',
        position: 'relative', overflow: 'hidden',
      }}
    >
      <div style={{ position: 'absolute', top: 0, right: 0, bottom: 0, width: 3, background: good ? 'var(--color-human)' : 'var(--color-machine)' }} />
      <div style={{ ...micro, color: good ? 'var(--color-human-deep)' : 'var(--color-muted)', marginBottom: 7 }}>
        {good ? `🏆 ${endingLabel(true, classic)}` : <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, verticalAlign: 'middle' }}><DrHoloEmblem size={13} /> {endingLabel(false, classic)}</span>} · {good ? '3 גבישים ומעלה' : 'פחות מ-3 גבישים'}
      </div>
      <h3 style={{ margin: '0 0 8px', fontSize: 17, fontWeight: 800, color: 'var(--color-ink)' }}>{ending.title}</h3>
      {ending.narrative && (
        <p style={{ margin: '0 0 10px', fontSize: 13, lineHeight: 1.7, color: 'var(--color-muted)' }}>
          <BidiText text={ending.narrative.length > 140 ? ending.narrative.slice(0, 140) + '…' : ending.narrative} />
        </p>
      )}
      {ending.drHoloDialog && (
        <p style={{ margin: 0, fontSize: 12, color: 'var(--color-muted)', fontStyle: 'italic', display: 'flex', alignItems: 'flex-start', gap: 5 }}>
          <span style={{ flexShrink: 0, marginTop: 1 }}><DrHoloEmblem size={14} /></span>
          <span><BidiText text={ending.drHoloDialog.length > 90 ? ending.drHoloDialog.slice(0, 90) + '…' : ending.drHoloDialog} /></span>
        </p>
      )}
      {good && ending.takeaway && (
        <p style={{ margin: '8px 0 0', fontSize: 12.5, lineHeight: 1.5, color: 'var(--color-human-deep)', fontWeight: 700 }}>
          💡 <BidiText text={ending.takeaway.length > 110 ? ending.takeaway.slice(0, 110) + '…' : ending.takeaway} />
        </p>
      )}
    </div>
  )
}

/* מודאל עריכת מסך סיום */
function EndingEditModal({ questId, which, ending, classic, onClose, onSaved }: {
  questId: string; which: 'good' | 'bad'; ending: EndingScene; classic: boolean
  onClose: () => void; onSaved: (patch: Partial<EndingScene>) => void
}) {
  const [title, setTitle] = useState(ending.title ?? '')
  const [narrative, setNarrative] = useState(ending.narrative ?? '')
  const [dialog, setDialog] = useState(ending.drHoloDialog ?? '')
  const [takeaway, setTakeaway] = useState(ending.takeaway ?? '')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const good = which === 'good'
  const synthId = good ? '__endingGood__' : '__endingBad__'
  useEscToClose(onClose)

  async function save() {
    if (saving) return
    setSaving(true); setError(null)
    try {
      const payload = { sceneId: synthId, title, narrative, drHoloDialog: dialog, ...(good ? { takeaway } : {}) }
      const res = await apiFetch(`/api/quests/${questId}/scene`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      if (!res.ok) { const b = await res.json().catch(() => null); throw new Error(b?.error ?? 'שמירה נכשלה') }
      onSaved({ title, narrative, drHoloDialog: dialog, ...(good ? { takeaway } : {}) })
      onClose()
    } catch (err) { setError(err instanceof Error ? err.message : 'שגיאה') } finally { setSaving(false) }
  }

  return (
    <div className="fixed inset-0 flex items-center justify-center p-4" style={{ ...modalBackdrop, zIndex: 60 }} onClick={onClose} role="dialog" aria-modal="true" aria-label="עריכת מסך סיום">
      <div className="holo-panel holo-panel--staff w-full" style={{ maxWidth: '40rem', maxHeight: '90vh', overflowY: 'auto' }} onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-4">
          <h2 className="holo-text-glow text-xl font-black" style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>✏️ {good ? `🏆 ${endingLabel(true, classic)}` : <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><DrHoloEmblem size={20} /> {endingLabel(false, classic)}</span>}</h2>
          <button className="holo-button holo-button--staff holo-button--sm" onClick={onClose} style={closeBtn}>✕</button>
        </div>
        <div className="mb-4">
          <label style={labelStyle}>כותרת המסך</label>
          <input value={title} onChange={(e) => setTitle(e.target.value)} style={{ ...fieldStyle, resize: 'none' }} />
        </div>
        <div className="mb-4">
          <label style={labelStyle}>טקסט סיכום</label>
          <textarea value={narrative} onChange={(e) => setNarrative(e.target.value)} rows={5} style={fieldStyle} placeholder="הטקסט שמוצג לתלמיד בסיום…" />
        </div>
        <div className="mb-4">
          <label style={{ ...labelStyle, display: 'inline-flex', alignItems: 'center', gap: 5 }}><DrHoloEmblem size={15} /> דיאלוג ד"ר הולו</label>
          <textarea value={dialog} onChange={(e) => setDialog(e.target.value)} rows={3} style={fieldStyle} placeholder="מה ד&quot;ר הולו אומר בסיום…" />
        </div>
        {good && (
          <div className="mb-4">
            <label style={labelStyle}>💡 נקודה למחשבה / מוסר השכל (חובה במסך הסיום)</label>
            <textarea
              value={takeaway}
              onChange={(e) => setTakeaway(e.target.value)}
              rows={3}
              style={fieldStyle}
              placeholder="משפט מסכם מעורר מחשבה שמחבר את נושא השיעור למציאות של התלמידים…"
            />
          </div>
        )}
        {error && <p className="text-sm mb-3" style={{ ...panelWrong, padding: '0.45rem 0.8rem' }}>⚠️ {error}</p>}
        <div className="flex gap-3 justify-end">
          <button className="holo-button holo-button--staff" onClick={onClose} disabled={saving}>ביטול</button>
          <button className="holo-button holo-button--staff font-bold" onClick={save} disabled={saving}>{saving ? 'שומר…' : 'שמור'}</button>
        </div>
      </div>
    </div>
  )
}

/* סביבת עבודה משותפת על הדמיה — כרטיסי סצנות, יצירה/עריכת תמונות, עריכת סצנה.
   זהה לחלון שלאחר יצירה (QuestPreview) ולמצב טיוטה מהספרייה (QuestView). */
export default function QuestWorkspace({ questId, title, subtitle, scenes, entrySceneId, cover, endingGood, endingBad, warnings = [], hub, patchScene, patchEnding, workspaceActions, onTitleSave, objectives, readingScale, classic = false }: Props) {
  const unreachableScenes = useMemo(
    () => (scenes.length > 1 ? analyzeReachability({ entrySceneId: entrySceneId || scenes[0].id, scenes }).unreachable : []),
    [scenes, entrySceneId],
  )
  const [imgProgress, setImgProgress] = useState<ImageProgress | null>(null)
  const [imgWarnings, setImgWarnings] = useState<string[]>([])
  const [regeneratingSceneId, setRegeneratingSceneId] = useState<string | null>(null)
  /* תמונת עטיפה ופרומפט שעודכנו במסך הזה (מוצגים מיד, לפני שהשיעור נטען מחדש) */
  const [newCover, setNewCover] = useState<string | null>(null)
  const [newCoverPrompt, setNewCoverPrompt] = useState<string | null>(null)
  const coverUrl = newCover ?? cover?.imageUrl
  const coverPrompt = newCoverPrompt ?? cover?.imagePrompt ?? ''
  const [editingSceneId, setEditingSceneId] = useState<string | null>(null)
  const [editingEnding, setEditingEnding] = useState<'good' | 'bad' | null>(null)
  const [toast, setToast] = useState<string | null>(null)
  const [audioProgress, setAudioProgress] = useState<ImageProgress | null>(null)
  const [audioWarnings, setAudioWarnings] = useState<string[]>([])
  /* "צור תמונות מחדש" — בורר סגנון (ששת הסגנונות) לפני יצירה-מחדש של כל התמונות */
  const [stylePickerOpen, setStylePickerOpen] = useState(false)
  useEscToClose(() => setStylePickerOpen(false), stylePickerOpen)

  /* עריכת שם ההדמיה inline בכותרת (רק כשסופק onTitleSave) */
  const [titleDraft, setTitleDraft] = useState(title)
  const [savingTitle, setSavingTitle] = useState(false)
  useEffect(() => setTitleDraft(title), [title])
  async function commitTitle() {
    const next = titleDraft.trim()
    if (!onTitleSave || next === title || !next) { setTitleDraft(title); return }
    setSavingTitle(true)
    try {
      await onTitleSave(next)
      flashToast('שם השיעור עודכן ✓')
    } catch (err) {
      setTitleDraft(title)
      flashToast(err instanceof Error ? err.message : 'עדכון השם נכשל')
    } finally {
      setSavingTitle(false)
    }
  }
  /* "בצע שיפורים" — מריץ את בדיקת העובדות/התקניות בשרת ומחיל את התיקונים שזוהו.
     refinedWarnings מחליף את ה-prop להצגה אחרי הריצה (האזהרות שנותרו). */
  const [refining, setRefining] = useState(false)
  const [refinedWarnings, setRefinedWarnings] = useState<string[] | null>(null)
  const shownWarnings = refinedWarnings ?? warnings

  const editingScene = editingSceneId ? scenes.find((s) => s.id === editingSceneId) ?? null : null

  /* קורא ל-POST /:id/refine, מחיל את הסצנות המתוקנות שחזרו דרך patchScene, ומעדכן את האזהרות */
  async function runRefine() {
    if (refining) return
    setRefining(true)
    try {
      const res = await apiFetch(`/api/quests/${questId}/refine`, { method: 'POST' })
      if (!res.ok) {
        const body = await res.json().catch(() => null)
        throw new Error(body?.error ?? 'ביצוע השיפורים נכשל')
      }
      const { gameData, correctedSceneIds, warnings: remaining } = await res.json()
      const fixedScenes = (gameData?.scenes ?? []) as Scene[]
      const ids: string[] = correctedSceneIds ?? []
      for (const id of ids) {
        if (id === '__endingGood__' && gameData?.endingGood) {
          patchEnding?.('good', gameData.endingGood)
        } else if (id === '__endingBad__' && gameData?.endingBad) {
          patchEnding?.('bad', gameData.endingBad)
        } else {
          const sc = fixedScenes.find((s) => s.id === id)
          if (sc) patchScene(id, sc)
        }
      }
      setRefinedWarnings(Array.isArray(remaining) ? remaining : [])
      flashToast(ids.length > 0 ? `בוצעו שיפורים ב-${ids.length} סצנות ✓` : 'לא נמצאו תיקונים נוספים')
    } catch (e) {
      flashToast(e instanceof Error ? e.message : 'ביצוע השיפורים נכשל')
    } finally {
      setRefining(false)
    }
  }

  function flashToast(text: string) {
    setToast(text)
    setTimeout(() => setToast(null), 2500)
  }

  /* עדכון ה-state אחרי שמירת סצנה במודאל + toast */
  function handleSceneSaved(updated: Scene) {
    patchScene(updated.id, updated)
    flashToast('הסצנה עודכנה ✓')
  }

  /* עריכה ישירה של תמונת סצנה בעברית (Gemini Image, שומרת קומפוזיציה ודמויות) */
  async function editImage(sceneId: string, instruction: string): Promise<{ imagePrompt?: string; editedInPlace?: boolean }> {
    const res = await apiFetch(`/api/quests/${questId}/edit-image`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sceneId, instruction }),
    })
    if (!res.ok) {
      const body = await res.json().catch(() => null)
      throw new Error(body?.error ?? 'עדכון התמונה נכשל')
    }
    const { imageUrl, imagePrompt, editedInPlace } = (await res.json()) as { imageUrl: string; imagePrompt?: string; editedInPlace?: boolean }
    if (sceneId === COVER_ID) {
      setNewCover(bustCache(imageUrl))
      if (imagePrompt) setNewCoverPrompt(imagePrompt)
    } else {
      patchScene(sceneId, { imageUrl: bustCache(imageUrl), ...(imagePrompt ? { imagePrompt } : {}) })
    }
    flashToast(editedInPlace ? 'התמונה הקיימת נערכה ישירות ✓' : 'התמונה עודכנה ✓')
    return { imagePrompt, editedInPlace }
  }

  /* יצירת קריינות עברית On-Demand (Gemini TTS) ב-SSE */
  async function generateAudio(regenerateAll = false) {
    if (audioProgress?.running) return
    setAudioProgress({ completed: 0, total: 0, running: true })
    setAudioWarnings([])
    try {
      const res = await apiFetch(`/api/quests/${questId}/generate-audio`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(regenerateAll ? { regenerateAll: true } : {}),
      })
      if (!res.ok || !res.body) {
        const body = res.ok ? null : await res.json().catch(() => null)
        throw new Error(body?.error ?? 'יצירת הקריינות נכשלה')
      }

      const reader = res.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''

      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        const events = buffer.split('\n\n')
        buffer = events.pop() ?? ''

        for (const block of events) {
          const line = block.split('\n').find((l) => l.startsWith('data: '))
          if (!line) continue
          const ev = JSON.parse(line.slice(6))

          if (ev.audioUrl) {
            if (ev.sceneId === '__endingGood__') patchEnding?.('good', { audioUrl: bustCache(ev.audioUrl) })
            else if (ev.sceneId === '__endingBad__') patchEnding?.('bad', { audioUrl: bustCache(ev.audioUrl) })
            else patchScene(ev.sceneId, { audioUrl: bustCache(ev.audioUrl) })
          }
          if (typeof ev.completed === 'number' && typeof ev.total === 'number') {
            setAudioProgress({ completed: ev.completed, total: ev.total, running: !ev.done })
          }
          if (ev.done) {
            if (Array.isArray(ev.warnings)) setAudioWarnings(ev.warnings)
            if (ev.completed > 0) flashToast('הקריינות מוכנה ✓')
          }
          if (ev.error) setAudioWarnings([ev.error])
        }
      }
    } catch (err) {
      setAudioWarnings([err instanceof Error ? err.message : 'שגיאה ביצירת הקריינות'])
    } finally {
      setAudioProgress((p) => (p ? { ...p, running: false } : null))
    }
  }

  /* יצירה מחדש של תמונת סצנה בודדת */
  async function regenerateImage(sceneId: string) {
    if (regeneratingSceneId) return
    setRegeneratingSceneId(sceneId)
    setImgWarnings([])
    try {
      const res = await apiFetch(`/api/quests/${questId}/regenerate-image`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sceneId, kind: 'scene' }),
      })
      if (!res.ok) {
        const body = await res.json().catch(() => null)
        throw new Error(body?.error ?? 'יצירת התמונה נכשלה')
      }
      const { imageUrl } = await res.json()
      if (sceneId === COVER_ID) { setNewCover(bustCache(imageUrl)); flashToast('תמונת העטיפה נוצרה ✓'); return }
      /* תמונות סיום מזוהות לפי ה-sceneId הסינתטי — הן לא ב-scenes[], ולכן patchScene לא
         ימצא אותן; מנתבים אותן ל-patchEnding (אחרת תמונת הסיום לא מתעדכנת בתצוגה). */
      patchScene(sceneId, { imageUrl: bustCache(imageUrl) })
    } catch (err) {
      setImgWarnings([err instanceof Error ? err.message : 'יצירת התמונה נכשלה'])
    } finally {
      setRegeneratingSceneId(null)
    }
  }

  /* יצירת כל התמונות — קריאת SSE ועדכון thumbnails אחד-אחד.
     style+regenerateAll: "צור תמונות מחדש" — כל התמונות נוצרות מחדש בסגנון שנבחר. */
  async function generateImages(style?: string) {
    if (imgProgress?.running) return
    setImgProgress({ completed: 0, total: 0, running: true })
    setImgWarnings([])
    try {
      const res = await apiFetch(`/api/quests/${questId}/generate-images`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(style ? { style, regenerateAll: true } : {}),
      })
      if (!res.ok || !res.body) {
        /* נדחה לפני שהתחיל (למשל התקרה היומית): ההודעה של השרת */
        const body = res.ok ? null : await res.json().catch(() => null)
        throw new Error(body?.error ?? 'יצירת התמונות נכשלה')
      }

      const reader = res.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''

      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        const events = buffer.split('\n\n')
        buffer = events.pop() ?? ''

        for (const block of events) {
          const line = block.split('\n').find((l) => l.startsWith('data: '))
          if (!line) continue
          const ev = JSON.parse(line.slice(6))

          if (ev.imageUrl) {
            if (ev.kind === 'cover') {
              setNewCover(bustCache(ev.imageUrl))
            } else if (ev.kind === 'scene') {
              patchScene(ev.sceneId, { imageUrl: bustCache(ev.imageUrl) })
            } else {
              const scene = scenes.find((s) => s.id === ev.sceneId)
              if (scene?.collectableItem) {
                patchScene(ev.sceneId, { collectableItem: { ...scene.collectableItem, imageUrl: bustCache(ev.imageUrl) } })
              }
            }
          }
          if (typeof ev.completed === 'number' && typeof ev.total === 'number') {
            setImgProgress({ completed: ev.completed, total: ev.total, running: !ev.done })
          }
          if (ev.done && Array.isArray(ev.warnings)) setImgWarnings(ev.warnings)
          if (ev.error) setImgWarnings([ev.error])
        }
      }
    } catch (err) {
      setImgWarnings([err instanceof Error ? err.message : 'שגיאה ביצירת התמונות'])
    } finally {
      setImgProgress((p) => (p ? { ...p, running: false } : null))
    }
  }

  return (
    <div dir="rtl" style={{ position: 'relative', minHeight: '100vh', overflowX: 'clip', background: 'var(--page-background)' }}>
      <style>{`
        .qw-banner {
          position: sticky; top: 0; z-index: 20;
          min-height: 76px; box-sizing: border-box; display: flex; align-items: center;
          background: var(--color-machine); color: var(--color-ink);
          border-bottom: var(--border-staff);
        }
        .qw-banner-inner {
          width: 100%; padding: 12px 28px; box-sizing: border-box;
          display: flex; align-items: center; gap: 14px;
          font-family: var(--font-display);
        }
        .qw-layout {
          position: relative; z-index: 2; font-family: var(--font-display);
          width: 100%; padding: 0; box-sizing: border-box; min-height: calc(100vh - 76px);
          display: grid; grid-template-columns: minmax(0, 2fr) 1px minmax(0, 1fr);
          grid-template-areas: "main divider aside"; gap: 0; align-items: start;
        }
        .qw-col-divider { grid-area: divider; width: 1px; background: var(--color-line); align-self: stretch; }
        .qw-main {
          grid-area: main; min-width: 0; width: 100%; max-width: 968px; justify-self: center;
          padding: 24px 24px 44px; box-sizing: border-box;
          display: flex; flex-direction: column; gap: 22px;
        }
        .qw-aside {
          grid-area: aside; position: sticky; top: 76px; height: calc(100vh - 76px); overflow-y: auto;
          width: 100%; padding: 24px 0; box-sizing: border-box;
          display: flex; flex-direction: column; align-items: center; gap: 16px;
        }
        .qw-aside-card { width: calc(100% - 32px); max-width: 404px; flex-shrink: 0; box-sizing: border-box; }
        .qw-section-divider { width: 100%; height: 1px; background: var(--color-line); flex-shrink: 0; }
        .qw-notes {
          width: calc(100% - 32px); max-width: 404px; flex: 1 1 auto; box-sizing: border-box;
          display: flex; flex-direction: column; min-height: 110px;
        }
        .qw-notes-body { flex: 1; min-height: 0; overflow-y: auto; padding-inline-end: 4px; }
        .qw-note-row {
          display: flex; align-items: flex-start; gap: 10px; padding: 9px 6px; border-radius: 8px;
          font-size: 14.5px; line-height: 1.5; color: var(--color-human-deep);
          transition: background-color 0.12s ease;
        }
        .qw-note-row:hover { background: var(--color-ink-wash); }
        .qw-actions { display: flex; flex-direction: column; gap: 10px; }
        .qw-actions button { width: 100%; justify-content: center; }
        .qw-divider { height: 1px; width: 100%; background: var(--color-line-strong); margin-block: 4px; }
        /* מסכי הסיום מיושרים לאותו רוחב כמו חלונות הסצנות (ללא תמונה, בלי השדרה והמרווח בצדדים) */
        .qw-endings { width: 100%; max-width: 920px; margin: 0 auto; padding-inline: 72px; box-sizing: border-box; }
        .qw-endings-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; }
        @media (max-width: 980px) {
          .qw-banner { min-height: 0; }
          .qw-banner-inner { padding: 10px 16px; gap: 10px; }
          .qw-banner-hint { display: none; }
          .qw-layout { grid-template-columns: 1fr; grid-template-areas: "aside" "divider" "main"; min-height: auto; }
          .qw-col-divider { width: 100%; height: 1px; }
          .qw-aside { position: static; height: auto; overflow: visible; padding: 18px 16px; }
          .qw-aside-card, .qw-notes { width: 100%; max-width: none; }
          .qw-notes { flex: none; max-height: 240px; }
          .qw-main { padding: 18px 16px 36px; }
          .qw-actions { flex-direction: row; flex-wrap: wrap; }
          .qw-actions > span { flex: 1 1 160px; }
          .qw-divider { flex-basis: 100%; }
          .qw-endings { padding-inline: 0; }
        }
        @media (max-width: 640px) {
          .qw-endings-grid { grid-template-columns: 1fr; }
        }
      `}</style>

      {/* ── באנר עליון מקובע מעל שני צדדי הממשק: שם השיעור, פרטיו וכפתור יציאה ללא שמירה ── */}
      <header className="qw-banner">
        <div className="qw-banner-inner">
          <div style={{ display: 'grid', placeItems: 'center', width: 44, height: 44, borderRadius: 12, flexShrink: 0, background: 'var(--color-surface)', border: 'var(--border-staff)', color: 'var(--color-ink)' }}>
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M12 2 2 7l10 5 10-5-10-5z" /><path d="m2 17 10 5 10-5" /><path d="m2 12 10 5 10-5" /></svg>
          </div>
          <div style={{ flex: 1, minWidth: 0 }}>
            {onTitleSave ? (
              <Tooltip text="לחצו על השם כדי לערוך את כותרת השיעור" block>
                <input
                  value={titleDraft}
                  onChange={(e) => setTitleDraft(e.target.value)}
                  onBlur={commitTitle}
                  onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }}
                  disabled={savingTitle}
                  aria-label="עריכת שם השיעור"
                  style={{
                    margin: 0, fontSize: 22, fontWeight: 800, color: 'var(--color-ink)', width: '100%',
                    background: 'transparent', border: '2px solid transparent', borderRadius: 8,
                    padding: '1px 5px', marginInlineStart: -6, fontFamily: 'var(--font-display)',
                    opacity: savingTitle ? 0.6 : 1,
                  }}
                  onFocus={(e) => { e.currentTarget.style.background = 'var(--color-surface)'; e.currentTarget.style.borderColor = 'var(--color-ink)' }}
                  onMouseLeave={(e) => { if (document.activeElement !== e.currentTarget) e.currentTarget.style.background = 'transparent' }}
                />
              </Tooltip>
            ) : (
              <h1 style={{ margin: 0, fontSize: 22, fontWeight: 800, color: 'var(--color-ink)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{title}</h1>
            )}
            {subtitle && <div style={{ fontFamily: 'var(--font-mono)', fontSize: 11, fontWeight: 600, letterSpacing: '.12em', color: 'var(--color-ink)', marginTop: 2 }}>{subtitle}</div>}
          </div>
          <span className="qw-banner-hint" style={{ fontSize: 13, fontWeight: 600, color: 'var(--color-ink)', whiteSpace: 'nowrap' }}>✏️ לחצו על סצנה לעריכה</span>
          {workspaceActions?.onExitWithoutSave && (
            <Tooltip text={workspaceActions.exitTooltip ?? 'יציאה ללא שמירת השינויים שנעשו בעמוד זה'}>
              <button
                type="button"
                onClick={() => void workspaceActions.onExitWithoutSave?.()}
                className="holo-button holo-button--staff holo-button--sm"
                style={{
                  display: 'inline-flex', alignItems: 'center', gap: 6, minHeight: 44, padding: '0 14px',
                  fontFamily: 'var(--font-display)', fontSize: 16, fontWeight: 700, whiteSpace: 'nowrap',
                }}
              >
                {WsIcons.exit}
                יציאה
              </button>
            </Tooltip>
          )}
        </div>
      </header>

      <div className="qw-layout">
        {/* ── עמודה ימנית מקובעת (ב-RTL): כפתורי הפעולה ומתחתם בועת ההערות הקבועה ── */}
        <aside className="qw-aside" aria-label="פעולות והערות השיעור">
          <div className="qw-aside-card" style={{ ...panelStaff, padding: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ ...micro, fontSize: 10, color: 'var(--color-muted)' }}>פעולות שיעור</div>
            <div className="qw-actions">
              {/* 1. צור תמונות מחדש (או השלם תמונות חסרות) */}
              {(() => {
                const allReady = hasAllSceneImages(scenes)
                const imgTip = allReady
                  ? 'יצירה מחדש של כל תמונות השיעור (כולל תמונת העטיפה) עם אפשרות לבחור סגנון אמנותי אחר'
                  : 'השלמת תמונות שטרם נוצרו לעמודי השיעור'
                return (
                  <Tooltip text={imgTip} block>
                    <button
                      className="holo-button holo-button--staff"
                      disabled={imgProgress?.running}
                      onClick={() => (allReady ? setStylePickerOpen(true) : generateImages())}
                      style={{ display: 'flex', alignItems: 'center', gap: 9, padding: '11px 18px', cursor: imgProgress?.running ? 'default' : 'pointer', fontFamily: 'var(--font-display)', fontSize: 14.5, fontWeight: 700, whiteSpace: 'nowrap' }}
                    >
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="3" width="18" height="18" rx="2" /><circle cx="9" cy="9" r="2" /><path d="m21 15-3.1-3.1a2 2 0 0 0-2.8 0L6 21" /></svg>
                      {imgProgress?.running ? 'יוצר תמונות…' : allReady ? 'צור תמונות מחדש' : 'השלם תמונות חסרות'}
                    </button>
                  </Tooltip>
                )
              })()}

              {/* 2. צור מחדש */}
              {workspaceActions && (
                <WsButton
                  variant="ghost"
                  icon={WsIcons.refresh}
                  onClick={workspaceActions.onRegenerate}
                  tooltip={workspaceActions.regenerateTooltip ?? 'יצירת שיעור חדש מאפס'}
                >
                  צור מחדש
                </WsButton>
              )}

              <div className="qw-divider" role="separator" />

              {/* 3. הוסף קריינות */}
              {(() => {
                const allHaveAudio = scenes.length > 0 && scenes.every((s) => !!s.audioUrl)
                const audioTip = allHaveAudio
                  ? 'יצירה מחדש של ההקראה הקולית בעברית לכל עמודי השיעור (שימושי אחרי עריכת טקסט)'
                  : 'הוספת הקראה קולית בעברית לכל עמודי השיעור כדי שתלמידים יוכלו גם להאזין לסיפור'
                return (
                  <Tooltip text={audioTip} block>
                    <button
                      className="holo-button holo-button--staff"
                      disabled={audioProgress?.running}
                      onClick={() => void generateAudio(allHaveAudio)}
                      style={{ display: 'flex', alignItems: 'center', gap: 9, padding: '11px 18px', cursor: audioProgress?.running ? 'default' : 'pointer', fontFamily: 'var(--font-display)', fontSize: 14.5, fontWeight: 700, whiteSpace: 'nowrap' }}
                    >
                      <span>🔊</span>
                      {audioProgress?.running ? 'יוצר קריינות…' : allHaveAudio ? 'צור קריינות מחדש' : 'הוסף קריינות'}
                    </button>
                  </Tooltip>
                )
              })()}

              <div className="qw-divider" role="separator" />

              {/* 4. בטל שינויים, 5. שמור, 6. נסה שיעור */}
              {workspaceActions?.onUndo && (
                <WsButton
                  variant="ghost"
                  icon={WsIcons.undo}
                  onClick={workspaceActions.onUndo}
                  disabled={workspaceActions.undoDisabled}
                  tooltip={
                    workspaceActions.undoDisabled
                      ? 'אין שינויים שניתן לבטל — הכפתור יהפוך לפעיל לאחר עריכה של השיעור'
                      : 'ביטול כל העריכות שנעשו בשיעור מאז פתיחת העמוד ושחזור הגרסה המקורית'
                  }
                >
                  בטל שינויים
                </WsButton>
              )}
              {workspaceActions && (
                <WsButton
                  variant="primary"
                  icon={WsIcons.check}
                  onClick={workspaceActions.onSave}
                  tooltip="שמירת השיעור והחזרה לספריית השיעורים"
                >
                  שמור
                </WsButton>
              )}
              {workspaceActions && (
                <WsButton
                  variant="play"
                  icon={WsIcons.play}
                  onClick={workspaceActions.onPlay}
                  disabled={workspaceActions.playDisabled}
                  tooltip={
                    workspaceActions.playDisabled
                      ? 'יש להשלים תמונות לכל עמודי השיעור לפני שניתן לנסות אותו'
                      : 'פתיחת השיעור במצב משחק כדי להתנסות בו מנקודת המבט של התלמידים'
                  }
                >
                  נסה שיעור
                </WsButton>
              )}
            </div>
          </div>

          {/* מד התקדמות יצירת תמונות */}
          {imgProgress && imgProgress.total > 0 && (
            <div className="holo-panel holo-panel--staff qw-aside-card" style={{ padding: 14 }}>
              <div className="flex items-center justify-between mb-2">
                <span className="holo-text-glow font-bold text-sm">🎨 {imgProgress.running ? 'יוצר תמונות…' : 'התמונות מוכנות!'}</span>
                <span className="text-xs" style={{ color: 'var(--color-muted)' }}>{imgProgress.completed}/{imgProgress.total}</span>
              </div>
              <div style={{ ...progressTrack, height: '0.75rem' }}>
                <div style={{
                  ...progressFill,
                  width: `${(imgProgress.completed / imgProgress.total) * 100}%`,
                  transition: 'width 0.4s ease',
                }} />
              </div>
            </div>
          )}

          {/* מד התקדמות יצירת קריינות עברית (Gemini TTS) */}
          {audioProgress && audioProgress.total > 0 && (
            <div className="holo-panel holo-panel--staff qw-aside-card" style={{ padding: 14 }}>
              <div className="flex items-center justify-between mb-2">
                <span className="holo-text-glow font-bold text-sm">🔊 {audioProgress.running ? 'יוצר קריינות עברית…' : 'הקריינות מוכנה!'}</span>
                <span className="text-xs" style={{ color: 'var(--color-muted)' }}>{audioProgress.completed}/{audioProgress.total}</span>
              </div>
              <div style={{ ...progressTrack, height: '0.75rem' }}>
                <div style={{
                  ...progressFill,
                  width: `${(audioProgress.completed / audioProgress.total) * 100}%`,
                  transition: 'width 0.4s ease',
                }} />
              </div>
            </div>
          )}

          {/* פס הפרדה עדין בין אזור הכפתורים לבועת ההערות */}
          <div className="qw-section-divider" role="separator" />

          {/* בועת הערות קבועה מתחת לכפתורים — בעיצוב כרטיס ההתראות האחיד של ממשק המורה, עם גלילה פנימית */}
          {(() => {
            const allNotes = [
              ...shownWarnings.map((text, i) => ({ key: `s-${i}`, text })),
              ...imgWarnings.map((text, i) => ({ key: `i-${i}`, text })),
              ...audioWarnings.map((text, i) => ({ key: `a-${i}`, text })),
            ]
            const hasNotes = allNotes.length > 0
            return (
              <section
                aria-label="הערות לשיעור"
                className="qw-notes"
                style={{
                  ...panelStaff,
                  padding: '12px 15px',
                  background: 'var(--color-human-tint)',
                  color: 'var(--color-human-deep)',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6, flexShrink: 0, fontSize: 16.5, fontWeight: 800, lineHeight: 1.35, color: 'var(--color-human-deep)' }}>
                  <span style={{ display: 'inline-flex', flexShrink: 0, color: 'var(--color-human-deep)' }}>
                    <Icon name={hasNotes ? 'alert' : 'info'} size={20} />
                  </span>
                  <span>{hasNotes ? (allNotes.length === 1 ? 'הערה אחת לתשומת לב' : `${allNotes.length} הערות לתשומת לב`) : 'הערות'}</span>
                </div>
                <div className="qw-notes-body">
                  {hasNotes ? (
                    <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column' }}>
                      {allNotes.map((n, i) => (
                        <li key={n.key} style={{ borderTop: i === 0 ? 'none' : '1px solid var(--color-line-strong)' }}>
                          <div className="qw-note-row">
                            <span style={{ display: 'inline-flex', flexShrink: 0, marginTop: 2, color: 'var(--color-human-deep)' }}>
                              <Icon name="alert" size={18} />
                            </span>
                            <span style={{ flex: 1, minWidth: 0 }}>{n.text}</span>
                          </div>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <div style={{ borderTop: '1px solid var(--color-line-strong)', padding: '10px 6px', fontSize: 15, lineHeight: 1.5, color: 'var(--color-human-deep)' }}>
                      אין הערות
                    </div>
                  )}
                </div>
                {shownWarnings.length > 0 && (
                  <div style={{ marginTop: 10, paddingTop: 8, borderTop: '1px solid var(--color-line-strong)', flexShrink: 0 }}>
                    <Tooltip text="הרצת תיקון אוטומטי לניסוחים, לעובדות ולהערות שנמצאו בשיעור" block>
                      <button
                        className="holo-button holo-button--staff"
                        style={{ width: '100%', minHeight: 44, padding: '0 16px', fontSize: 15, fontWeight: 800, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}
                        disabled={refining}
                        onClick={runRefine}
                      >
                        {refining ? 'מבצע שיפורים…' : '✨ בצע שיפורים'}
                      </button>
                    </Tooltip>
                  </div>
                )}
              </section>
            )
          })()}
        </aside>

        {/* פס הפרדה עדין בין השליש הימני (כפתורים והערות) לשני השלישים השמאליים (עמודי השיעור) */}
        <div className="qw-col-divider" aria-hidden />

        {/* ── עמודה שמאלית (ב-RTL): גלילת העמודים השונים (סצנות ומסכי סיום) ── */}
        <main className="qw-main">

          {unreachableScenes.length > 0 && (
            <div role="alert" className="holo-panel holo-panel--staff w-full" style={{ maxWidth: 920, marginInline: 'auto', background: 'var(--color-human-tint)', borderColor: 'var(--color-human-deep)', color: 'var(--color-human-deep)' }}>
              <p className="text-sm font-bold mb-1">
                ⚠ {unreachableScenes.length === 1 ? 'סצנה אחת אינה נגישה מהפתיחה' : `${unreachableScenes.length} סצנות אינן נגישות מהפתיחה`}
              </p>
              <p className="text-sm" style={{ color: 'var(--color-ink)' }}>
                {unreachableScenes.map((s) => s.title).join(' · ')} — תלמידים יוכלו לסיים את השיעור בלעדיהן, והחידות בהן לא ייספרו לגבישים.
              </p>
            </div>
          )}

          {hub && (hub.sections ?? [hub]).map((section, index) => (
            <div key={section.hubSceneId} className="holo-panel holo-panel--staff w-full" style={{ maxWidth: 920, marginInline: 'auto' }}>
              <h3 className="holo-text-glow font-bold mb-2">🗺️ צומת {index + 1} · {section.hubTitle} · {section.paths.length} דרכים</h3>
              <ol className="flex flex-col gap-1 text-sm">
                {section.paths.map((path, i) => (
                  <li key={i}>
                    <b style={{ color: 'var(--color-machine-deep)' }}>{i + 1}. {path.entryChoiceText}</b>
                    {path.sceneTitles.filter((title, j) => j > 0 || title !== path.entryChoiceText).map((title, j) => <span key={j}> ← {title}</span>)}
                    {path.keyId && <span> · איסוף מפתח וחזרה לצומת</span>}
                    {hub.sections && !path.keyId && <span> · {index + 1 === hub.sections.length ? 'מעבר לשיא' : 'המשך למקטע הבא'}</span>}
                  </li>
                ))}
              </ol>
            </div>
          ))}

          <SceneCards
            scenes={scenes}
            coverUrl={coverUrl}
            coverRegenerating={regeneratingSceneId === COVER_ID}
            onRegenerateCover={() => regenerateImage(COVER_ID)}
            onRegenerateImage={regenerateImage}
            regeneratingSceneId={regeneratingSceneId}
            onEditScene={setEditingSceneId}
          />

          {/* מסכי תוצאה — endingGood ו-endingBad (בלי תמונות, מיושרים לרוחב של שאר החלונות) */}
          {(endingGood || endingBad) && (
            <div className="qw-endings">
              <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 14 }}>
                <div style={{ flex: 1, height: 1, background: 'var(--color-line-strong)' }} />
                <span style={{ ...micro, fontSize: 9, color: 'var(--color-muted)', whiteSpace: 'nowrap' }}>מסכי תוצאה · נבחרים לפי ביצועים בזמן משחק</span>
                <div style={{ flex: 1, height: 1, background: 'var(--color-line-strong)' }} />
              </div>
              <div className="qw-endings-grid">
                {endingGood && (
                  <EndingCard which="good" ending={endingGood} classic={classic}
                    onEdit={() => setEditingEnding('good')} />
                )}
                {endingBad && (
                  <EndingCard which="bad" ending={endingBad} classic={classic}
                    onEdit={() => setEditingEnding('bad')} />
                )}
              </div>
            </div>
          )}
        </main>
      </div>

      {/* בורר סגנון ל"צור תמונות מחדש" — בחירת סגנון מתחילה יצירה-מחדש של כל התמונות */}
      {stylePickerOpen && (
        <div
          className="fixed inset-0 flex items-center justify-center p-4"
          style={{ ...modalBackdrop, zIndex: 60 }}
          onClick={() => setStylePickerOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label="בחירת סגנון תמונות"
        >
          <div
            className="holo-panel holo-panel--staff w-full"
            style={{ maxWidth: '30rem' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-2">
              <h2 className="holo-text-glow text-xl font-black">🎨 צור תמונות מחדש</h2>
              <button onClick={() => setStylePickerOpen(false)} className="holo-button holo-button--staff holo-button--sm" style={closeBtn} title="סגור">✕</button>
            </div>
            <p className="text-sm mb-4" style={{ color: 'var(--color-muted)' }}>
              בחרו סגנון אמנותי — כל תמונות השיעור ייווצרו מחדש בסגנון שנבחר.
            </p>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 10 }}>
              {ART_STYLES.map((a) => (
                <button
                  key={a.key}
                  className="holo-button holo-button--staff"
                  onClick={() => { setStylePickerOpen(false); void generateImages(a.key) }}
                  style={{
                    display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6,
                    padding: '14px 6px',
                  }}
                >
                  <span style={{ fontSize: 24 }}>{a.icon}</span>
                  <span style={{ fontSize: 12, fontWeight: 600 }}>{a.label}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* מודאל עריכת סצנה */}
      {editingScene && (() => {
        const isFirstFixedLab = editingScene.id === scenes[0]?.id && editingScene.puzzle?.type !== 'tileSwap'
        return (
          <SceneEditModal
            questId={questId}
            scene={editingScene}
            fixedLab={isFirstFixedLab}
            coverUrl={coverUrl}
            coverPrompt={coverPrompt}
            onCoverPromptSaved={(p) => setNewCoverPrompt(p)}
            onClose={() => setEditingSceneId(null)}
            onSaved={handleSceneSaved}
            onRegenerateImage={regenerateImage}
            onEditImage={editImage}
            regenerating={isFirstFixedLab ? regeneratingSceneId === COVER_ID : regeneratingSceneId === editingScene.id}
            objectives={objectives}
            readingScale={readingScale}
          />
        )
      })()}

      {/* מודאל עריכת מסך סיום */}
      {editingEnding && (endingGood || endingBad) && (
        <EndingEditModal
          questId={questId}
          which={editingEnding}
          ending={editingEnding === 'good' ? endingGood! : endingBad!}
          classic={classic}
          onClose={() => setEditingEnding(null)}
          onSaved={(patch) => { patchEnding?.(editingEnding, patch); flashToast('מסך הסיום עודכן ✓') }}
        />
      )}

      {/* toast אישור */}
      {toast && (
        <div
          className="holo-panel holo-panel--staff fixed"
          style={{
            bottom: '2rem', left: '50%', transform: 'translateX(-50%)', zIndex: 70,
            padding: '0.7rem 1.4rem',
          }}
        >
          {toast}
        </div>
      )}
    </div>
  )
}
