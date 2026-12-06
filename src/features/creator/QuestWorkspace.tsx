import { useEffect, useState, type ReactNode } from 'react'
import { stageFor } from '../player/lab/labComposition'
import { apiFetch } from '../../shared/lib/api'
import { useEscToClose } from '../../shared/ui/useModalA11y'
import { ART_STYLES, type GeneratedQuest, type HubInfo } from './creatorStore'
import SceneCards from './SceneCards'
import SceneEditModal from './SceneEditModal'
import DrHoloEmblem from '../../shared/ui/DrHoloEmblem'
import { fieldStyle as fieldBase, modalBackdrop, panelStaff, panelWrong, progressFill, progressTrack } from '../../styles/ui'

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
  /* תמונת העטיפה של השיעור, כפי שנשמרה; מה שנוצר במסך הזה מוצג מיד (state מקומי) */
  cover?: { imagePrompt?: string; imageUrl?: string }
  endingGood?: EndingScene
  endingBad?: EndingScene
  /* אזהרות מבנה והצגת ה-Hub — קיימים רק מיד אחרי יצירה */
  warnings?: string[]
  hub?: HubInfo | null
  /* עדכון סצנה במקור הנתונים של ההורה (store או state מקומי) */
  patchScene: (sceneId: string, patch: Partial<Scene>) => void
  patchEnding?: (which: 'good' | 'bad', patch: Partial<EndingScene>) => void
  /* כפתורי פעולה ייעודיים להקשר (שמירה/חזרה/נסה הדמיה) */
  actions?: ReactNode
  /* עריכת שם ההדמיה — אופציונלי (רק בדף העריכה, QuestView; לא ב-QuestPreview שאחרי יצירה) */
  onTitleSave?: (newTitle: string) => Promise<void> | void
  /* יעדי הלמידה של ההדמיה — לבורר התיוג במודאל עריכת הסצנה */
  objectives?: { id: string; text: string }[]
  /* רמת הטקסט של ההדמיה (game_data.readingScale) — שכבת הגיל לבדיקת אורך הטקסט בעורך */
  readingScale?: number | null
}

/* כפתור פעולה בעמודי הטיוטות. שלושת הסוגים (primary / ghost / play) נראים אותו דבר: כפתור פעולה רגיל;
   המילה והאייקון אומרים מה הכפתור עושה. משותף ל-QuestPreview ו-QuestView. */
export function WsButton({ icon, children, onClick, disabled }: { variant: 'primary' | 'ghost' | 'play'; icon: ReactNode; children: ReactNode; onClick: () => void; disabled?: boolean }) {
  const style: React.CSSProperties = {
    display: 'flex', alignItems: 'center', gap: 9, padding: '11px 22px', cursor: disabled ? 'not-allowed' : 'pointer',
    fontFamily: 'var(--font-display)', fontSize: 14.5, fontWeight: 700, whiteSpace: 'nowrap',
  }
  return (
    <button className="holo-button holo-button--staff" onClick={disabled ? undefined : onClick} disabled={disabled} style={style}>{icon}{children}</button>
  )
}

/* אייקוני קו לכפתורי הפעולה */
export const WsIcons = {
  check: <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12" /></svg>,
  refresh: <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M3 12a9 9 0 0 1 15-6.7L21 8" /><path d="M21 3v5h-5" /><path d="M21 12a9 9 0 0 1-15 6.7L3 16" /><path d="M3 21v-5h5" /></svg>,
  play: <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" stroke="none"><path d="M8 5v14l11-7z" /></svg>,
  undo: <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M9 14 4 9l5-5" /><path d="M4 9h11a5 5 0 0 1 5 5v1a5 5 0 0 1-5 5H9" /></svg>,
}

/* כפתורי הפעולה המשותפים לעמוד היצירה (QuestPreview) ולעמוד העריכה (QuestView).
   *מקור יחיד* — כל שינוי בכפתורים חל אוטומטית על שני העמודים. onUndo אופציונלי —
   רק ב-QuestView (עריכת הדמיה קיימת) יש "מצב מקורי" לחזור אליו; ב-QuestPreview
   (מיד אחרי יצירה) אין עדיין עריכות, אז אין צורך בכפתור. */
export function WorkspaceActions({ onSave, onRegenerate, onPlay, onUndo, undoDisabled }: { onSave: () => void; onRegenerate: () => void; onPlay: () => void; onUndo?: () => void; undoDisabled?: boolean }) {
  return (
    <>
      <WsButton variant="primary" icon={WsIcons.check} onClick={onSave}>שמור</WsButton>
      {/* תמיד גלוי כשהעמוד תומך בביטול (QuestView) — מנוטרל (לא מוסתר) כשאין מה לבטל */}
      {onUndo && <WsButton variant="ghost" icon={WsIcons.undo} onClick={onUndo} disabled={undoDisabled}>בטל שינויים</WsButton>}
      <WsButton variant="ghost" icon={WsIcons.refresh} onClick={onRegenerate}>צור מחדש</WsButton>
      <WsButton variant="play" icon={WsIcons.play} onClick={onPlay}>נסה שיעור</WsButton>
    </>
  )
}

const micro: React.CSSProperties = { fontFamily: 'var(--font-mono)', fontSize: 10, letterSpacing: '.2em', textTransform: 'uppercase' }
const fieldStyle: React.CSSProperties = {
  ...fieldBase, width: '100%',
  padding: '0.6rem 0.8rem', fontSize: '0.95rem', resize: 'vertical' as const,
}
const labelStyle: React.CSSProperties = { display: 'block', marginBottom: '0.4rem', fontSize: '0.85rem', fontWeight: 700, color: 'var(--color-machine-deep)' }
/* כפתור סגירה (✕) בחלון קופץ */
const closeBtn: React.CSSProperties = { width: 36, height: 36, padding: 0, display: 'grid', placeItems: 'center', flexShrink: 0, fontSize: '1rem' }

/* כרטיס מסך סיום — הסיפור נסגר / הסיפור נשאר פתוח */
/* המזהה של תמונת העטיפה בנתיבי התמונות של השרת (היא אינה סצנה) */
const COVER_ID = '__cover__'

/* תמונת העטיפה של השיעור: התמונה שמייצגת אותו מחוץ לשיעור (הפורטל של מסך בחירת השיעורים, כרטיס השיעור ברשימות).
   נוצרת יחד עם שאר התמונות; כאן רואים אותה ואפשר ליצור אותה מחדש */
function CoverCard({ url, busy, disabled, onCreate }: { url?: string; busy: boolean; disabled: boolean; onCreate: () => void }) {
  return (
    <div data-cover-card style={{ ...panelStaff, width: '100%', maxWidth: 920, margin: '0 auto', display: 'flex', gap: 18, padding: '16px 18px', alignItems: 'center', flexWrap: 'wrap' }}>
      <div style={{ width: 240, maxWidth: '100%', aspectRatio: '16 / 9', flexShrink: 0, borderRadius: 10, overflow: 'hidden', border: '2px solid var(--color-ink)', background: 'var(--color-machine-tint)', display: 'grid', placeItems: 'center' }}>
        {url
          ? <img src={url} alt="תמונת העטיפה של השיעור" style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block', opacity: busy ? 0.45 : 1 }} />
          : <span style={{ fontSize: 14, color: 'var(--color-muted)', padding: 10, textAlign: 'center' }}>{busy ? 'התמונה נוצרת…' : 'עוד אין תמונת עטיפה'}</span>}
      </div>
      <div style={{ flex: '1 1 300px', minWidth: 0 }}>
        <h3 style={{ margin: '0 0 6px', fontSize: 18, fontWeight: 800, color: 'var(--color-ink)' }}>תמונת העטיפה של השיעור</h3>
        <p style={{ margin: '0 0 12px', fontSize: 16, lineHeight: 1.55, color: 'var(--color-ink)' }}>
          התמונה שמייצגת את השיעור. התלמידים רואים אותה בפורטל, לפני שהם נכנסים לשיעור, והיא מופיעה בכרטיס השיעור בספרייה.
          {!url && !busy && ' היא נוצרת יחד עם שאר התמונות של השיעור.'}
        </p>
        <button className="holo-button holo-button--staff holo-button--sm" onClick={onCreate} disabled={busy || disabled} data-cover-create
          style={{ minHeight: 44, padding: '0 18px', fontSize: 16, fontWeight: 700, fontFamily: 'var(--font-display)' }}>
          {busy ? 'התמונה נוצרת…' : url ? 'יצירת תמונת עטיפה חדשה' : 'יצירת תמונת עטיפה'}
        </button>
      </div>
    </div>
  )
}

function EndingCard({ which, ending, onEdit }: {
  which: 'good' | 'bad'; ending: EndingScene
  onEdit: () => void
}) {
  const good = which === 'good'
  return (
    <div
      onClick={onEdit}
      style={{
        ...panelStaff,
        flex: '1 1 320px', minWidth: 0, display: 'flex', gap: 14, padding: '16px 18px', cursor: 'pointer',
        position: 'relative', overflow: 'hidden',
      }}
    >
      <div style={{ position: 'absolute', top: 0, right: 0, bottom: 0, width: 3, background: good ? 'var(--color-human)' : 'var(--color-machine)' }} />
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ ...micro, color: good ? 'var(--color-human-deep)' : 'var(--color-muted)', marginBottom: 7 }}>
          {good ? '🏆 הסיפור נסגר' : <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, verticalAlign: 'middle' }}><DrHoloEmblem size={13} /> הסיפור נשאר פתוח</span>} · {good ? '3 גבישים ומעלה' : 'פחות מ-3 גבישים'}
        </div>
        <h3 style={{ margin: '0 0 8px', fontSize: 17, fontWeight: 800, color: 'var(--color-ink)' }}>{ending.title}</h3>
        {ending.narrative && (
          <p style={{ margin: '0 0 10px', fontSize: 13, lineHeight: 1.7, color: 'var(--color-muted)' }}>
            {ending.narrative.length > 120 ? ending.narrative.slice(0, 120) + '…' : ending.narrative}
          </p>
        )}
        {ending.drHoloDialog && (
          <p style={{ margin: 0, fontSize: 12, color: 'var(--color-muted)', fontStyle: 'italic', display: 'flex', alignItems: 'flex-start', gap: 5 }}>
            <span style={{ flexShrink: 0, marginTop: 1 }}><DrHoloEmblem size={14} /></span>
            <span>{ending.drHoloDialog.length > 80 ? ending.drHoloDialog.slice(0, 80) + '…' : ending.drHoloDialog}</span>
          </p>
        )}
      </div>
      <div style={{ position: 'relative', width: 120, flexShrink: 0, borderRadius: 10, overflow: 'hidden', border: '2px solid var(--color-ink)', alignSelf: 'stretch', minHeight: 90 }}>
        <img src={stageFor(which === 'good' ? 'closed' : 'open').src} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
      </div>
    </div>
  )
}

/* מודאל עריכת מסך סיום */
function EndingEditModal({ questId, which, ending, onClose, onSaved }: {
  questId: string; which: 'good' | 'bad'; ending: EndingScene
  onClose: () => void; onSaved: (patch: Partial<EndingScene>) => void
}) {
  const [title, setTitle] = useState(ending.title ?? '')
  const [narrative, setNarrative] = useState(ending.narrative ?? '')
  const [dialog, setDialog] = useState(ending.drHoloDialog ?? '')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const good = which === 'good'
  const synthId = good ? '__endingGood__' : '__endingBad__'
  useEscToClose(onClose)

  async function save() {
    if (saving) return
    setSaving(true); setError(null)
    try {
      const res = await apiFetch(`/api/quests/${questId}/scene`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sceneId: synthId, title, narrative, drHoloDialog: dialog }),
      })
      if (!res.ok) { const b = await res.json().catch(() => null); throw new Error(b?.error ?? 'שמירה נכשלה') }
      onSaved({ title, narrative, drHoloDialog: dialog })
      onClose()
    } catch (err) { setError(err instanceof Error ? err.message : 'שגיאה') } finally { setSaving(false) }
  }

  return (
    <div className="fixed inset-0 flex items-center justify-center p-4" style={{ ...modalBackdrop, zIndex: 60 }} onClick={onClose} role="dialog" aria-modal="true" aria-label="עריכת מסך סיום">
      <div className="holo-panel holo-panel--staff w-full" style={{ maxWidth: '40rem', maxHeight: '90vh', overflowY: 'auto' }} onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-4">
          <h2 className="holo-text-glow text-xl font-black" style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>✏️ {good ? '🏆 הסיפור נסגר' : <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><DrHoloEmblem size={20} /> הסיפור נשאר פתוח</span>}</h2>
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
export default function QuestWorkspace({ questId, title, subtitle, scenes, cover, endingGood, endingBad, warnings = [], hub, patchScene, patchEnding, actions, onTitleSave, objectives, readingScale }: Props) {
  const [imgProgress, setImgProgress] = useState<ImageProgress | null>(null)
  const [imgWarnings, setImgWarnings] = useState<string[]>([])
  const [regeneratingSceneId, setRegeneratingSceneId] = useState<string | null>(null)
  /* תמונת עטיפה שנוצרה במסך הזה (מוצגת מיד, לפני שהשיעור נטען מחדש) */
  const [newCover, setNewCover] = useState<string | null>(null)
  const coverUrl = newCover ?? cover?.imageUrl
  const [editingSceneId, setEditingSceneId] = useState<string | null>(null)
  const [editingEnding, setEditingEnding] = useState<'good' | 'bad' | null>(null)
  const [toast, setToast] = useState<string | null>(null)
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
        const sc = fixedScenes.find((s) => s.id === id)
        if (sc) patchScene(id, sc)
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
    <div dir="rtl" style={{ position: 'relative', minHeight: '100vh', overflow: 'hidden', background: 'var(--page-background)' }}>

      <div className="flex flex-col items-center min-h-screen p-6 gap-6 mx-auto" style={{ position: 'relative', zIndex: 2, fontFamily: 'var(--font-display)', width: '100%', maxWidth: 960 }}>
      <header className="w-full" style={{ display: 'flex', alignItems: 'center', gap: 14, marginTop: 8, maxWidth: 760 }}>
        <div style={{ display: 'grid', placeItems: 'center', width: 46, height: 46, borderRadius: 12, flexShrink: 0, background: 'var(--color-surface)', border: 'var(--border-staff)', color: 'var(--color-machine-deep)' }}>
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M12 2 2 7l10 5 10-5-10-5z" /><path d="m2 17 10 5 10-5" /><path d="m2 12 10 5 10-5" /></svg>
        </div>
        <div style={{ flex: 1, minWidth: 0 }}>
          {onTitleSave ? (
            <input
              value={titleDraft}
              onChange={(e) => setTitleDraft(e.target.value)}
              onBlur={commitTitle}
              onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }}
              disabled={savingTitle}
              title="לחצו לעריכת שם השיעור"
              style={{
                margin: 0, fontSize: 24, fontWeight: 800, color: 'var(--color-machine-deep)', width: '100%',
                background: 'transparent', border: '2px solid transparent', borderRadius: 8,
                padding: '1px 5px', marginInlineStart: -6, fontFamily: 'var(--font-display)',
                opacity: savingTitle ? 0.6 : 1,
              }}
              onFocus={(e) => { e.currentTarget.style.background = 'var(--color-surface)'; e.currentTarget.style.borderColor = 'var(--color-ink)' }}
              onMouseLeave={(e) => { if (document.activeElement !== e.currentTarget) e.currentTarget.style.background = 'transparent' }}
            />
          ) : (
            <h1 style={{ margin: 0, fontSize: 24, fontWeight: 800, color: 'var(--color-machine-deep)' }}>{title}</h1>
          )}
          {subtitle && <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10.5, letterSpacing: '.18em', color: 'var(--color-muted)', marginTop: 4 }}>{subtitle}</div>}
        </div>
        <span style={{ fontSize: 11.5, color: 'var(--color-muted)', whiteSpace: 'nowrap' }}>✏️ לחצו על סצנה לעריכה</span>
      </header>

      {/* אזהרות מבנה */}
      {shownWarnings.length > 0 && (
        <div className="holo-panel holo-panel--staff w-full" style={{ background: 'var(--color-human-tint)', color: 'var(--color-human-deep)' }}>
          <h3 className="font-bold mb-2" style={{ color: 'var(--color-human-deep)' }}>⚠️ אזהרות מבנה</h3>
          <ul className="text-sm flex flex-col gap-1" style={{ color: 'var(--color-human-deep)' }}>
            {shownWarnings.map((w, i) => <li key={i}>• {w}</li>)}
          </ul>
          {/* בצע שיפורים — מיישם את התיקונים המוזכרים למעלה (בדיקת עובדות/תקניות בשרת) */}
          <div className="mt-3">
            <button
              className="holo-button holo-button--staff text-sm"
              style={{ padding: '0.5rem 1.4rem' }}
              disabled={refining}
              onClick={runRefine}
            >
              {refining ? 'מבצע שיפורים…' : '✨ בצע שיפורים'}
            </button>
          </div>
        </div>
      )}

      {/* תצוגת מבנה ה-Hub */}
      {hub && (
        <div className="holo-panel holo-panel--staff w-full">
          <h3 className="holo-text-glow font-bold mb-2">🗺️ מבנה: צומת עם {hub.paths.length} מסלולים</h3>
          <p className="text-sm mb-2" style={{ color: 'var(--color-muted)' }}>
            צומת: <b>{hub.hubTitle}</b>
            {hub.lockedChoiceText && <> · יציאה נעולה: "{hub.lockedChoiceText}"</>}
          </p>
          <div className="flex flex-col gap-1 text-sm">
            {hub.paths.map((p, i) => (
              <div key={i}>
                <span style={{ color: 'var(--color-machine-deep)', fontWeight: 700 }}>מסלול {i + 1}:</span>{' '}
                "{p.entryChoiceText}" ← {p.sceneTitles.join(' ← ')}
                {p.keyId && <span style={{ color: 'var(--color-muted)' }}> (🗝️ {p.keyId})</span>}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* מד התקדמות יצירת תמונות */}
      {imgProgress && imgProgress.total > 0 && (
        <div className="holo-panel holo-panel--staff w-full">
          <div className="flex items-center justify-between mb-2">
            <span className="holo-text-glow font-bold">🎨 {imgProgress.running ? 'יוצר תמונות…' : 'התמונות מוכנות!'}</span>
            <span className="text-sm" style={{ color: 'var(--color-muted)' }}>{imgProgress.completed}/{imgProgress.total}</span>
          </div>
          <div style={{ ...progressTrack, height: '0.85rem' }}>
            <div style={{
              ...progressFill,
              width: `${(imgProgress.completed / imgProgress.total) * 100}%`,
              transition: 'width 0.4s ease',
            }} />
          </div>
        </div>
      )}

      {imgWarnings.length > 0 && (
        <div className="holo-panel holo-panel--staff w-full" style={{ background: 'var(--color-human-tint)' }}>
          <ul className="text-sm flex flex-col gap-1" style={{ color: 'var(--color-human-deep)' }}>
            {imgWarnings.map((w, i) => <li key={i}>⚠️ {w}</li>)}
          </ul>
        </div>
      )}

      <CoverCard url={coverUrl} busy={regeneratingSceneId === COVER_ID} disabled={!!regeneratingSceneId || !!imgProgress?.running} onCreate={() => regenerateImage(COVER_ID)} />

      <SceneCards
        scenes={scenes}
        onRegenerateImage={regenerateImage}
        regeneratingSceneId={regeneratingSceneId}
        onEditScene={setEditingSceneId}
      />

      {/* מסכי תוצאה — endingGood ו-endingBad (לא בשרשרת הרגילה, נבחרים לפי קריסטלים בזמן ריצה) */}
      {(endingGood || endingBad) && (
        <div style={{ width: '100%', maxWidth: 920, margin: '0 auto' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 14 }}>
            <div style={{ flex: 1, height: 1, background: 'var(--color-line-strong)' }} />
            <span style={{ ...micro, fontSize: 9, color: 'var(--color-muted)', whiteSpace: 'nowrap' }}>מסכי תוצאה · נבחרים לפי ביצועים בזמן משחק</span>
            <div style={{ flex: 1, height: 1, background: 'var(--color-line-strong)' }} />
          </div>
          <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap' }}>
            {endingGood && (
              <EndingCard which="good" ending={endingGood}
                onEdit={() => setEditingEnding('good')} />
            )}
            {endingBad && (
              <EndingCard which="bad" ending={endingBad}
                onEdit={() => setEditingEnding('bad')} />
            )}
          </div>
        </div>
      )}

      <div className="flex gap-3 mb-10 flex-wrap justify-center" style={{ width: '100%', maxWidth: 760 }}>
        {/* לפני שנוצרו תמונות: "צור תמונות" (משלים חסרות). אחרי: "צור תמונות מחדש" —
            פותח בורר סגנון, והבחירה מייצרת מחדש את *כל* התמונות בסגנון החדש. */}
        {(() => {
          const hasImages = scenes.some((s) => s.imageUrl)
          return (
            <button
              className="holo-button holo-button--staff"
              disabled={imgProgress?.running}
              onClick={() => (hasImages ? setStylePickerOpen(true) : generateImages())}
              style={{ display: 'flex', alignItems: 'center', gap: 9, padding: '11px 22px', cursor: imgProgress?.running ? 'default' : 'pointer', fontFamily: 'var(--font-display)', fontSize: 14.5, fontWeight: 700, whiteSpace: 'nowrap' }}
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="3" width="18" height="18" rx="2" /><circle cx="9" cy="9" r="2" /><path d="m21 15-3.1-3.1a2 2 0 0 0-2.8 0L6 21" /></svg>
              {imgProgress?.running ? 'יוצר תמונות…' : hasImages ? 'צור תמונות מחדש' : 'צור תמונות'}
            </button>
          )
        })()}
        {actions}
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
      {editingScene && (
        <SceneEditModal
          questId={questId}
          scene={editingScene}
          fixedLab={editingScene.id === scenes[0]?.id && editingScene.puzzle?.type !== 'tileSwap'}
          onClose={() => setEditingSceneId(null)}
          onSaved={handleSceneSaved}
          onRegenerateImage={regenerateImage}
          regenerating={regeneratingSceneId === editingScene.id}
          objectives={objectives}
          readingScale={readingScale}
        />
      )}

      {/* מודאל עריכת מסך סיום */}
      {editingEnding && (endingGood || endingBad) && (
        <EndingEditModal
          questId={questId}
          which={editingEnding}
          ending={editingEnding === 'good' ? endingGood! : endingBad!}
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
    </div>
  )
}
