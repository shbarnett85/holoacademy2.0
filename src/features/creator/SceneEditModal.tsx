import { useLayoutEffect, useMemo, useState } from 'react'
import { apiFetch } from '../../shared/lib/api'
import { PRIMARY_SCREEN, fitsScreen, gradeBandOfLevel, questionWordBudget, sceneDisplayText, OPTION_WORD_BUDGET, wordCount } from '../../shared/lib/sceneText'
import { useEscToClose } from '../../shared/ui/useModalA11y'
import type { GeneratedQuest } from './creatorStore'
import { fieldStyle as fieldBase, modalBackdrop, panelAi, panelWrong } from '../../styles/ui'

type Scene = GeneratedQuest['game_data']['scenes'][number]

interface Props {
  questId: string
  scene: Scene
  onClose: () => void
  onSaved: (scene: Scene) => void
  /* יצירה מחדש של התמונה — מנוהל ב-QuestWorkspace (מעדכן את ה-store) */
  onRegenerateImage: (sceneId: string) => void
  /* עריכת תמונת סצנה/עטיפה מהוראה חופשית בעברית (עריכה ישירה ב-Gemini Image עם שמירת קומפוזיציה) */
  onEditImage?: (sceneId: string, instruction: string) => Promise<{ imagePrompt?: string; editedInPlace?: boolean } | string | undefined>
  fixedLab?: boolean
  /* עבור שקופית 1 (fixedLab): תמונת העטיפה והפרומפט שלה ניתנים לעריכה ישירות מתוך המודאל */
  coverUrl?: string
  coverPrompt?: string
  onCoverPromptSaved?: (prompt: string) => void
  regenerating: boolean
  /* יעדי הלמידה של ההדמיה — לבורר תיוג האתגר (רק כשהוגדרו יעדים ביצירה) */
  objectives?: { id: string; text: string }[]
  /* רמת הטקסט של ההדמיה — שכבת הגיל לבדיקת אורך הטקסט */
  readingScale?: number | null
}

interface ShortenSide { narrative: string; drHoloDialog: string; words: number; pages: number }
interface ShortenProposal { needed: boolean; ok: boolean; reasons: string[]; before?: ShortenSide; after?: ShortenSide; checks?: { grammar: string[]; facts: string[] } }

const fieldStyle: React.CSSProperties = {
  ...fieldBase,
  width: '100%',
  padding: '0.6rem 0.8rem',
  fontSize: '0.95rem',
  resize: 'vertical',
}

const labelStyle: React.CSSProperties = {
  display: 'block',
  marginBottom: '0.4rem',
  fontSize: '0.85rem',
  fontWeight: 700,
  color: 'var(--color-machine-deep)',
}

/* כפתור קטן עם סימן בלבד (✕): סגירה / הסרת שורה */
const iconBtn: React.CSSProperties = { width: 34, height: 34, padding: 0, display: 'grid', placeItems: 'center', flexShrink: 0, fontSize: '0.95rem' }
/* הערת תשומת לב (אורך טקסט) */
const attention: React.CSSProperties = { background: 'var(--color-human-tint)', color: 'var(--color-human-deep)', border: '1.5px solid var(--color-human-deep)' }

/* מודאל עריכת סצנה — נרטיב, חידה, ופרומפט תמונה */
export default function SceneEditModal({
  questId,
  scene,
  onClose,
  onSaved,
  onRegenerateImage,
  onEditImage,
  fixedLab = false,
  coverUrl,
  coverPrompt = '',
  onCoverPromptSaved,
  regenerating,
  objectives = [],
  readingScale = null,
}: Props) {
  const [title, setTitle] = useState(scene.title ?? '')
  const [narrative, setNarrative] = useState(scene.narrative ?? '')
  const [dialog, setDialog] = useState(scene.drHoloDialog ?? '')
  /* כלל "אורך טקסט לתלמיד": האם הטקסט נכנס במסך אחד (fitsScreen מכוילת מול Chrome) + הצעת קיצור לאישור */
  const [shortenState, setShortenState] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle')
  const [proposal, setProposal] = useState<ShortenProposal | null>(null)
  const [shortenMsg, setShortenMsg] = useState('')
  const [imagePrompt, setImagePrompt] = useState(fixedLab ? coverPrompt : (scene.imagePrompt ?? ''))
  const [editInstruction, setEditInstruction] = useState('')
  const [editingImage, setEditingImage] = useState(false)
  const [editStatus, setEditStatus] = useState<string | null>(null)
  const imageTargetId = fixedLab ? '__cover__' : scene.id
  const previewImageUrl = fixedLab ? coverUrl : scene.imageUrl

  const QUICK_IMAGE_EDITS = ['תאורה חמה יותר', 'הפוך לשקיעה', 'הפוך ללילה', 'הסר טקסט מהתמונה']

  async function applyHebrewImageEdit() {
    if (!onEditImage || editingImage || regenerating || !editInstruction.trim()) return
    setEditingImage(true)
    setError(null)
    setEditStatus(null)
    try {
      const res = await onEditImage(imageTargetId, editInstruction.trim())
      const nextPrompt = typeof res === 'string' ? res : res?.imagePrompt
      const inPlace = typeof res === 'object' && res !== null && res.editedInPlace === true
      if (nextPrompt) {
        setImagePrompt(nextPrompt)
        if (fixedLab) onCoverPromptSaved?.(nextPrompt)
      }
      setEditInstruction('')
      setEditStatus(inPlace ? '✓ התמונה הקיימת נערכה ישירות תוך שמירה על הקומפוזיציה' : '✓ התמונה עודכנה בהצלחה')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'עדכון התמונה נכשל')
    } finally {
      setEditingImage(false)
    }
  }

  const hasPuzzle = !!scene.puzzle
  const band = gradeBandOfLevel(readingScale)
  const fit = useMemo(
    () => fitsScreen(sceneDisplayText({ narrative, drHoloDialog: dialog }), band, PRIMARY_SCREEN, { actionRows: Math.max(1, (scene.puzzle ? 1 : 0) + (scene.collectableItem ? 1 : 0)) }),
    [narrative, dialog, band, scene.puzzle, scene.collectableItem],
  )
  async function requestShorten() {
    setShortenState('loading'); setShortenMsg(''); setProposal(null)
    try {
      const res = await apiFetch(`/api/quests/${questId}/scene/${encodeURIComponent(scene.id)}/shorten`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ narrative, drHoloDialog: dialog }),
      })
      const body = await res.json().catch(() => null)
      if (!res.ok) throw new Error(body?.error ?? 'הצעת הקיצור נכשלה')
      const p = body as ShortenProposal
      if (!p.needed) { setShortenState('idle'); setShortenMsg('הטקסט כבר נכנס במסך אחד.'); return }
      if (!p.ok || !p.after) { setShortenState('error'); setShortenMsg(p.reasons.join(' · ') || 'לא הצלחנו לקצר בלי לאבד עובדה שהאתגר נשען עליה. אפשר לקצר ידנית.'); return }
      setProposal(p); setShortenState('ready')
    } catch (e) {
      setShortenState('error'); setShortenMsg(e instanceof Error ? e.message : 'הצעת הקיצור נכשלה')
    }
  }
  function approveShorten() {
    if (!proposal?.after) return
    setNarrative(proposal.after.narrative); setDialog(proposal.after.drHoloDialog)
    setProposal(null); setShortenState('idle'); setShortenMsg('הקיצור הוחל — לא לשכוח לשמור את הסצנה.')
  }
  function cancelShorten() { setProposal(null); setShortenState('idle'); setShortenMsg('') }
  const puzzleType = scene.puzzle?.type
  const [question, setQuestion] = useState(scene.puzzle?.question ?? '')
  const [choices, setChoices] = useState(scene.puzzle?.choices ?? [])
  const [explCorrect, setExplCorrect] = useState(scene.puzzle?.explanationCorrect ?? '')
  const [explIncorrect, setExplIncorrect] = useState(scene.puzzle?.explanationIncorrect ?? '')

  /* שדות ספציפיים-לסוג — כדי שלכל סוג אתגר תהיה דרך עריכה (לא רק בחירה-מרובה) */
  const [words, setWords] = useState(scene.puzzle?.words ?? [])              // wordSearch
  const [pairs, setPairs] = useState(scene.puzzle?.pairs ?? [])              // memory
  const [sentence, setSentence] = useState(scene.puzzle?.sentence ?? '')     // wordCompletion
  const [answers, setAnswers] = useState(scene.puzzle?.answers ?? (scene.puzzle?.answer ? [scene.puzzle.answer] : []))
  const [wordBank, setWordBank] = useState(scene.puzzle?.wordBank ?? [])
  const [items, setItems] = useState(scene.puzzle?.items ?? [])             // sequenceOrder
  const [hangmanAnswer, setHangmanAnswer] = useState(scene.puzzle?.answer ?? '') // hangman
  const [situation, setSituation] = useState(scene.puzzle?.situation ?? '') // moralDilemma
  const [moralChoices, setMoralChoices] = useState(scene.puzzle?.moralChoices ?? [])
  const [quizQuestions, setQuizQuestions] = useState(scene.puzzle?.questions ?? []) // finalQuiz
  const [objectiveId, setObjectiveId] = useState(scene.puzzle?.objectiveId ?? '')   // תיוג יעד למידה

  const [saving, setSaving] = useState(false)
  const [audioUrl, setAudioUrl] = useState<string | undefined>(scene.audioUrl)
  const [regeneratingAudio, setRegeneratingAudio] = useState(false)
  const [audioStatus, setAudioStatus] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [confirmDiscard, setConfirmDiscard] = useState(false)
  const [panelEl, setPanelEl] = useState<HTMLDivElement | null>(null)
  const spokenTextChanged = narrative !== (scene.narrative ?? '') || dialog !== (scene.drHoloDialog ?? '')

  /* זיהוי שינויים שלא נשמרו — למניעת אובדן עבודה בלחיצה מקרית על Escape / רקע / ✕ */
  const isDirty = useMemo(() => {
    if (title !== (scene.title ?? '')) return true
    if (narrative !== (scene.narrative ?? '')) return true
    if (dialog !== (scene.drHoloDialog ?? '')) return true
    if (imagePrompt !== (fixedLab ? coverPrompt : (scene.imagePrompt ?? ''))) return true
    if (hasPuzzle) {
      if (question !== (scene.puzzle?.question ?? '')) return true
      if (explCorrect !== (scene.puzzle?.explanationCorrect ?? '')) return true
      if (explIncorrect !== (scene.puzzle?.explanationIncorrect ?? '')) return true
      if (JSON.stringify(choices) !== JSON.stringify(scene.puzzle?.choices ?? [])) return true
      if (JSON.stringify(pairs) !== JSON.stringify(scene.puzzle?.pairs ?? [])) return true
      if (JSON.stringify(words) !== JSON.stringify(scene.puzzle?.words ?? [])) return true
      if (sentence !== (scene.puzzle?.sentence ?? '')) return true
      if (JSON.stringify(items) !== JSON.stringify(scene.puzzle?.items ?? [])) return true
      if (situation !== (scene.puzzle?.situation ?? '')) return true
      if (JSON.stringify(moralChoices) !== JSON.stringify(scene.puzzle?.moralChoices ?? [])) return true
      if (JSON.stringify(quizQuestions) !== JSON.stringify(scene.puzzle?.questions ?? [])) return true
      if (objectiveId !== (scene.puzzle?.objectiveId ?? '')) return true
    }
    return false
  }, [title, narrative, dialog, imagePrompt, fixedLab, coverPrompt, scene, hasPuzzle, question, explCorrect, explIncorrect, choices, pairs, words, sentence, items, situation, moralChoices, quizQuestions, objectiveId])

  function requestClose() {
    if (saving) return
    if (!isDirty) { onClose(); return }
    setConfirmDiscard(true)
    panelEl?.scrollTo({ top: 0, behavior: 'smooth' })
  }

  function updateChoice(id: string, text: string) {
    setChoices((cs) => cs.map((c) => (c.id === id ? { ...c, text } : c)))
  }
  function selectCorrectChoice(id: string) {
    setChoices((cs) => cs.map((c) => ({ ...c, isCorrect: c.id === id })))
  }
  function updateList(setter: typeof setWords, idx: number, value: string) {
    setter((arr) => arr.map((v, i) => (i === idx ? value : v)))
  }
  function removeFromList(setter: typeof setWords, idx: number) {
    setter((arr) => arr.filter((_, i) => i !== idx))
  }

  /* שמירת הסצנה (PATCH) ועדכון ה-state בהורה — ללא סגירת המודאל. מחזיר אם הצליח. */
  async function persist(): Promise<boolean> {
    /* ולידציית כותרת: לא ריקה, ולא ארוכה משיוצג יפה בכותרת הסצנה במשחק */
    const t = title.trim()
    if (!t) throw new Error('כותרת הסצנה לא יכולה להיות ריקה')
    if (t.length > 80) throw new Error('כותרת הסצנה ארוכה מדי (עד 80 תווים)')
    const payload: Record<string, unknown> = {
      sceneId: scene.id,
      title: t,
      narrative,
      ...(fixedLab ? { coverImagePrompt: imagePrompt } : { imagePrompt }),
    }
    if (dialog !== (scene.drHoloDialog ?? '')) payload.drHoloDialog = dialog
    if (hasPuzzle) {
      const puzzlePayload: Record<string, unknown> = {
        question,
        explanationCorrect: explCorrect,
        explanationIncorrect: explIncorrect,
      }
      /* שולחים כל שדה ספציפי-לסוג רק אם היה קיים במקור — לא לדרוס חידה עם מבנה ריק */
      if (scene.puzzle?.choices) puzzlePayload.choices = choices
      if (scene.puzzle?.words) puzzlePayload.words = words
      if (scene.puzzle?.pairs) puzzlePayload.pairs = pairs
      if (scene.puzzle?.sentence !== undefined) puzzlePayload.sentence = sentence
      if (scene.puzzle?.answers) puzzlePayload.answers = answers
      else if (scene.puzzle?.answer !== undefined && puzzleType !== 'hangman') puzzlePayload.answer = answers[0] ?? ''
      if (scene.puzzle?.wordBank) puzzlePayload.wordBank = wordBank
      if (scene.puzzle?.items) puzzlePayload.items = items
      if (puzzleType === 'hangman') puzzlePayload.answer = hangmanAnswer
      if (scene.puzzle?.situation !== undefined) puzzlePayload.situation = situation
      if (scene.puzzle?.moralChoices) puzzlePayload.moralChoices = moralChoices
      if (scene.puzzle?.questions) puzzlePayload.questions = quizQuestions
      if (objectives.length > 0) puzzlePayload.objectiveId = objectiveId || null
      payload.puzzle = puzzlePayload
    }
    const res = await apiFetch(`/api/quests/${questId}/scene`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })
    if (!res.ok) {
      const body = await res.json().catch(() => null)
      throw new Error(body?.error ?? 'שמירת הסצנה נכשלה')
    }
    const { scene: updated } = await res.json()
    if (fixedLab) onCoverPromptSaved?.(imagePrompt)
    onSaved(updated)
    return true
  }

  async function save() {
    if (saving) return
    setSaving(true)
    setError(null)
    try {
      await persist()
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'שמירת הסצנה נכשלה')
    } finally {
      setSaving(false)
    }
  }

  /* "צור תמונה" — שומר קודם את הפרומפט הערוך (כדי שהתמונה תיווצר ממנו), ואז מרנדר מחדש */
  async function generateFromPrompt() {
    if (saving || regenerating) return
    setError(null)
    try {
      await persist()
      onRegenerateImage(imageTargetId)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'שמירת הסצנה נכשלה')
    }
  }

  /* רענון קריינות לסצנה הבודדת — שומר קודם את הטקסט הערוך ומפיק מחדש רק את הקליפ של סצנה זו */
  async function regenerateSceneAudio() {
    if (saving || regeneratingAudio) return
    setRegeneratingAudio(true)
    setError(null)
    setAudioStatus(null)
    try {
      await persist()
      const res = await apiFetch(`/api/quests/${questId}/regenerate-audio`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sceneId: scene.id }),
      })
      const body = await res.json().catch(() => null)
      if (!res.ok) throw new Error(body?.error ?? 'הפקת הקריינות נכשלה')
      const nextUrl = typeof body?.audioUrl === 'string' ? body.audioUrl : undefined
      if (nextUrl) {
        setAudioUrl(nextUrl)
        onSaved({ ...scene, title: title.trim(), narrative, drHoloDialog: dialog, audioUrl: nextUrl })
        setAudioStatus('✓ הקריינות לסצנה עודכנה בהצלחה')
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'הפקת הקריינות נכשלה')
    } finally {
      setRegeneratingAudio(false)
    }
  }

  useEscToClose(requestClose)
  useLayoutEffect(() => {
    if (!panelEl) return
    const opener = document.activeElement
    panelEl.focus({ preventScroll: true })
    return () => {
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true })
    }
  }, [panelEl])

  return (
    <div
      className="fixed inset-0 flex items-center justify-center p-4"
      style={{ ...modalBackdrop, zIndex: 60 }}
      onClick={requestClose}
      role="dialog"
      aria-modal="true"
      aria-label="עריכת סצנה"
    >
      <div
        ref={setPanelEl}
        tabIndex={-1}
        onKeyDown={e => {
          if (e.key !== 'Tab') return
          const controls = Array.from(e.currentTarget.querySelectorAll<HTMLElement>(
            'button, input, textarea, select, a[href], [tabindex], summary',
          )).filter(el => el.tabIndex >= 0 && !el.matches(':disabled') && el.getClientRects().length)
          const first = controls[0]
          const last = controls[controls.length - 1]
          if (!first) { e.preventDefault(); return }
          if (e.shiftKey && (e.target === first || e.target === e.currentTarget)) {
            e.preventDefault()
            last.focus()
          } else if (!e.shiftKey && e.target === last) {
            e.preventDefault()
            first.focus()
          }
        }}
        className="holo-panel holo-panel--staff w-full"
        style={{
          maxWidth: '40rem',
          maxHeight: '90vh',
          overflowY: 'auto',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-4">
          <h2 className="holo-text-glow text-xl font-black">✏️ עריכת סצנה — {scene.title}</h2>
          <button
            onClick={requestClose}
            className="cursor-pointer holo-button holo-button--staff holo-button--sm"
            style={iconBtn}
            title="סגור"
          >
            ✕
          </button>
        </div>

        {confirmDiscard && (
          <div
            role="alert"
            style={{
              ...attention,
              borderRadius: 12,
              padding: '12px 14px',
              marginBottom: 16,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: 10,
            }}
          >
            <span style={{ fontSize: 13.5, fontWeight: 700 }}>יש שינויים שלא נשמרו — לצאת בלי לשמור?</span>
            <div style={{ display: 'flex', gap: 8 }}>
              <button
                type="button"
                onClick={onClose}
                className="holo-button holo-button--sm"
                style={{ padding: '5px 12px', fontSize: 12.5, fontWeight: 700, background: 'var(--color-wrong)', color: 'var(--color-surface)' }}
              >
                צא בלי לשמור
              </button>
              <button
                type="button"
                onClick={() => setConfirmDiscard(false)}
                className="holo-button holo-button--staff holo-button--sm"
                style={{ padding: '5px 12px', fontSize: 12.5, fontWeight: 700 }}
              >
                המשך עריכה
              </button>
            </div>
          </div>
        )}

        {/* כותרת הסצנה */}
        <div className="mb-4">
          <label style={labelStyle}>כותרת הסצנה</label>
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            maxLength={80}
            style={{ ...fieldStyle, padding: '0.5rem 0.8rem', fontWeight: 700 }}
            placeholder="כותרת הסצנה…"
            dir="rtl"
          />
        </div>

        {/* נרטיב */}
        <div className="mb-4">
          <label style={labelStyle}>טקסט נרטיב</label>
          <textarea
            value={narrative}
            onChange={(e) => setNarrative(e.target.value)}
            rows={6}
            style={fieldStyle}
            placeholder="הטקסט הסיפורי של הסצנה…"
          />
          {/* דברי ד״ר הולו — חלק מטקסט הסצנה שהתלמיד רואה (נספר באורך) */}
          {(scene.drHoloDialog !== undefined || dialog) && (
            <div className="mt-2">
              <label style={labelStyle}>דברי ד״ר הולו (מוצגים בתוך הטקסט)</label>
              <textarea value={dialog} onChange={(e) => setDialog(e.target.value)} rows={2} style={fieldStyle} placeholder="משפט קצר של ד״ר הולו…" />
            </div>
          )}
          {/* כלל "אורך טקסט לתלמיד": תג + קיצור לאישור */}
          <div data-scene-fit={fit.fits ? 'ok' : 'long'} className="mt-2" style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            {fit.fits ? (
              <span style={{ fontSize: 13, color: 'var(--color-muted)' }}>{fit.words} מילים · נכנס במסך אחד של התלמיד</span>
            ) : (
              <>
                <span style={{ ...attention, fontSize: 13, fontWeight: 800, padding: '3px 10px', borderRadius: 20 }}>
                  ארוך מדי למסך אחד · {fit.words} מילים · יוצג ב-{fit.pages} עמודים
                </span>
                <button type="button" className="holo-button holo-button--staff holo-button--sm" onClick={requestShorten} disabled={shortenState === 'loading'} style={{ padding: '0.45rem 1rem', minHeight: 40, fontWeight: 700 }}>
                  {shortenState === 'loading' ? 'מקצר…' : 'קצר טקסט'}
                </button>
              </>
            )}
            {shortenMsg && <span role="status" style={shortenState === 'error' ? { ...panelWrong, fontSize: 13, padding: '2px 10px', borderRadius: 8 } : { fontSize: 13, color: 'var(--color-muted)' }}>{shortenMsg}</span>}
          </div>
          {proposal?.after && proposal.before && (
            <div data-shorten-proposal className="mt-3 rounded-lg p-3" style={{ ...panelAi }}>
              <div style={{ fontWeight: 800, marginBottom: 8 }}>הצעת קיצור — השוו ואשרו</div>
              <div style={{ display: 'grid', gap: 10, gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))' }}>
                <div>
                  <div style={{ ...labelStyle, marginBottom: 4 }}>לפני ({proposal.before.words} מילים, {proposal.before.pages} עמודים)</div>
                  <div style={{ whiteSpace: 'pre-line', fontSize: 14, lineHeight: 1.6 }}>{sceneDisplayText({ narrative: proposal.before.narrative, drHoloDialog: proposal.before.drHoloDialog })}</div>
                </div>
                <div>
                  <div style={{ ...labelStyle, marginBottom: 4 }}>אחרי ({proposal.after.words} מילים, {proposal.after.pages === 1 ? 'נכנס במסך אחד' : `${proposal.after.pages} עמודים`})</div>
                  <div style={{ whiteSpace: 'pre-line', fontSize: 14, lineHeight: 1.6 }}>{sceneDisplayText({ narrative: proposal.after.narrative, drHoloDialog: proposal.after.drHoloDialog })}</div>
                </div>
              </div>
              {proposal.checks && (proposal.checks.grammar.length > 0 || proposal.checks.facts.length > 0) && (
                <ul style={{ margin: '10px 0 0', paddingInlineStart: 18, fontSize: 13, color: 'var(--color-human-deep)' }}>
                  {[...proposal.checks.facts, ...proposal.checks.grammar].map((x, i) => <li key={i}>{x}</li>)}
                </ul>
              )}
              <div style={{ display: 'flex', gap: 10, marginTop: 12 }}>
                <button type="button" className="holo-button holo-button--staff" onClick={approveShorten} style={{ padding: '0.5rem 1.2rem', minHeight: 40, fontWeight: 800 }}>אשרו את הקיצור</button>
                <button type="button" className="holo-button holo-button--staff" onClick={cancelShorten} style={{ padding: '0.5rem 1.2rem', minHeight: 40, fontWeight: 700 }}>ביטול</button>
              </div>
            </div>
          )}
          {/* קריינות לסצנה הבודדת: האזנה והפקה מחדש אחרי עריכת נרטיב/דיאלוג */}
          <div className="mt-3 p-3 rounded-lg" style={{ background: 'var(--color-ink-wash)', border: '1px solid var(--color-line-strong)' }}>
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <span style={{ ...labelStyle, marginBottom: 0 }}>🔊 קריינות הסצנה</span>
              <button
                type="button"
                className="holo-button holo-button--staff holo-button--sm"
                onClick={() => void regenerateSceneAudio()}
                disabled={saving || regeneratingAudio || (!narrative.trim() && !dialog.trim())}
                style={{ padding: '0.35rem 0.85rem', fontSize: '0.82rem', fontWeight: 700 }}
              >
                {regeneratingAudio ? 'מפיק קריינות…' : audioUrl ? 'הפק מחדש קריינות לסצנה' : 'הפק קריינות לסצנה'}
              </button>
            </div>
            {audioUrl && (
              <audio controls src={audioUrl} style={{ width: '100%', height: 34, marginTop: 8 }} />
            )}
            {audioUrl && spokenTextChanged && !audioStatus && (
              <p className="text-xs mt-1.5 mb-0" style={{ color: 'var(--color-human-deep)', fontWeight: 600 }}>
                הטקסט השתנה — לחצו על &quot;הפק מחדש קריינות לסצנה&quot; כדי שהקול יתאים לנוסח החדש.
              </p>
            )}
            {audioStatus && (
              <p role="status" className="text-xs mt-1.5 mb-0" style={{ color: 'var(--color-correct-text)', fontWeight: 700 }}>
                {audioStatus}
              </p>
            )}
          </div>
        </div>

        {/* חידה */}
        {hasPuzzle && (
          <div
            className="mb-4 rounded-lg p-3"
            style={{ background: 'var(--color-ink-wash)', border: '1px solid var(--color-line-strong)' }}
          >
            <label style={labelStyle}>🧩 טקסט החידה</label>
            <textarea
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              rows={3}
              style={fieldStyle}
              placeholder="שאלת החידה…"
            />
            {(puzzleType === 'multipleChoice' || puzzleType === 'trueFalse') && (wordCount(question) > questionWordBudget(choices.length) || (choices.length > 2 && choices.some((c) => wordCount(c.text) > OPTION_WORD_BUDGET))) && (
              <p data-question-long style={{ ...attention, margin: '6px 0 0', fontSize: 13, padding: '6px 10px', borderRadius: 8 }}>
                הנוסח ארוך: כדי שהשאלה והתשובות ייכנסו במסך בלי גלילה — שאלה עד {questionWordBudget(choices.length)} מילים וכל תשובה עד {OPTION_WORD_BUDGET} מילים.
              </p>
            )}

            {/* תיוג יעד למידה — מזין את דיווח השליטה באנליטיקה */}
            {objectives.length > 0 && (
              <div className="mt-3">
                <label style={labelStyle}>🎯 יעד הלמידה שהאתגר בוחן</label>
                <select
                  value={objectiveId}
                  onChange={(e) => setObjectiveId(e.target.value)}
                  style={{ ...fieldStyle, padding: '0.5rem 0.7rem', cursor: 'pointer' }}
                  dir="rtl"
                >
                  <option value="">— ללא תיוג —</option>
                  {objectives.map((o) => (
                    <option key={o.id} value={o.id}>{o.text}</option>
                  ))}
                </select>
              </div>
            )}

            {choices.length > 0 && (
              <div className="mt-3 flex flex-col gap-2" role="radiogroup" aria-label="בחירת התשובה הנכונה">
                <span style={{ ...labelStyle, marginBottom: 0 }}>תשובות (לחצו על הסימון כדי לקבוע מה התשובה הנכונה)</span>
                {choices.map((c) => (
                  <div key={c.id} className="flex items-center gap-2">
                    <button
                      type="button"
                      role="radio"
                      aria-checked={c.isCorrect}
                      aria-label={c.isCorrect ? 'תשובה נכונה' : 'סמן כתשובה הנכונה'}
                      title={c.isCorrect ? 'תשובה נכונה' : 'לחצו לסמן כתשובה הנכונה'}
                      onClick={() => selectCorrectChoice(c.id)}
                      style={{ fontSize: '1.15rem', width: '1.9rem', height: '1.9rem', border: 'none', background: 'transparent', cursor: 'pointer', display: 'grid', placeItems: 'center', flexShrink: 0 }}
                    >
                      {c.isCorrect ? '✅' : '⬜'}
                    </button>
                    <input
                      value={c.text}
                      onChange={(e) => updateChoice(c.id, e.target.value)}
                      style={{ ...fieldStyle, padding: '0.4rem 0.7rem' }}
                    />
                  </div>
                ))}
              </div>
            )}

            {/* wordSearch — המילים שמחפשים בתפזורת */}
            {puzzleType === 'wordSearch' && (
              <div className="mt-3 flex flex-col gap-2">
                <span style={{ ...labelStyle, marginBottom: 0 }}>מילים בתפזורת</span>
                {words.map((w, i) => (
                  <div key={i} className="flex items-center gap-2">
                    <input value={w} onChange={(e) => updateList(setWords, i, e.target.value)} style={{ ...fieldStyle, padding: '0.4rem 0.7rem' }} />
                    <button type="button" className="holo-button holo-button--staff holo-button--sm" onClick={() => removeFromList(setWords, i)} style={iconBtn}>✕</button>
                  </div>
                ))}
                <button type="button" onClick={() => setWords((a) => [...a, ''])} className="text-sm holo-button holo-button--staff holo-button--sm" style={{ alignSelf: 'flex-start' }}>+ הוסף מילה</button>
              </div>
            )}

            {/* memory — מושג + הגדרה */}
            {(puzzleType === 'memory' || puzzleType === 'matchPairs') && (
              <div className="mt-3 flex flex-col gap-2">
                <span style={{ ...labelStyle, marginBottom: 0 }}>זוגות מושג ↔ הגדרה</span>
                {pairs.map((p, i) => (
                  <div key={i} className="flex items-center gap-2">
                    <input value={p.a} onChange={(e) => setPairs((arr) => arr.map((x, j) => (j === i ? { ...x, a: e.target.value } : x)))} placeholder="מושג" style={{ ...fieldStyle, padding: '0.4rem 0.7rem', flex: 1 }} />
                    <input value={p.b} onChange={(e) => setPairs((arr) => arr.map((x, j) => (j === i ? { ...x, b: e.target.value } : x)))} placeholder="הגדרה" style={{ ...fieldStyle, padding: '0.4rem 0.7rem', flex: 1 }} />
                    <button type="button" className="holo-button holo-button--staff holo-button--sm" onClick={() => setPairs((arr) => arr.filter((_, j) => j !== i))} style={iconBtn}>✕</button>
                  </div>
                ))}
                <button type="button" onClick={() => setPairs((a) => [...a, { a: '', b: '' }])} className="text-sm holo-button holo-button--staff holo-button--sm" style={{ alignSelf: 'flex-start' }}>+ הוסף זוג</button>
              </div>
            )}

            {/* wordCompletion — משפט + תשובות + בנק מילים */}
            {puzzleType === 'wordCompletion' && (
              <div className="mt-3 flex flex-col gap-2">
                <label style={{ ...labelStyle, marginBottom: 0 }}>משפט (עם ___ לחללים)</label>
                <textarea value={sentence} onChange={(e) => setSentence(e.target.value)} rows={2} style={fieldStyle} />
                <span style={{ ...labelStyle, marginBottom: 0, marginTop: '0.4rem' }}>תשובות (לפי סדר החללים)</span>
                {answers.map((a, i) => (
                  <div key={i} className="flex items-center gap-2">
                    <input value={a} onChange={(e) => updateList(setAnswers, i, e.target.value)} style={{ ...fieldStyle, padding: '0.4rem 0.7rem' }} />
                    <button type="button" className="holo-button holo-button--staff holo-button--sm" onClick={() => removeFromList(setAnswers, i)} style={iconBtn}>✕</button>
                  </div>
                ))}
                <button type="button" onClick={() => setAnswers((a) => [...a, ''])} className="text-sm holo-button holo-button--staff holo-button--sm" style={{ alignSelf: 'flex-start' }}>+ הוסף תשובה</button>
                {wordBank.length > 0 && (
                  <>
                    <span style={{ ...labelStyle, marginBottom: 0, marginTop: '0.4rem' }}>בנק מילים</span>
                    {wordBank.map((w, i) => (
                      <div key={i} className="flex items-center gap-2">
                        <input value={w} onChange={(e) => updateList(setWordBank, i, e.target.value)} style={{ ...fieldStyle, padding: '0.4rem 0.7rem' }} />
                        <button type="button" className="holo-button holo-button--staff holo-button--sm" onClick={() => removeFromList(setWordBank, i)} style={iconBtn}>✕</button>
                      </div>
                    ))}
                  </>
                )}
              </div>
            )}

            {/* sequenceOrder — טקסט כל פריט (הסדר הנכון נשמר) */}
            {puzzleType === 'sequenceOrder' && (
              <div className="mt-3 flex flex-col gap-2">
                <span style={{ ...labelStyle, marginBottom: 0 }}>פריטי הרצף (לפי הסדר הנכון)</span>
                {items.map((it, i) => (
                  <input key={it.id} value={it.text} onChange={(e) => setItems((arr) => arr.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)))} style={{ ...fieldStyle, padding: '0.4rem 0.7rem' }} />
                ))}
              </div>
            )}

            {/* hangman — המושג לניחוש */}
            {puzzleType === 'hangman' && (
              <div className="mt-3">
                <label style={labelStyle}>המילה/המושג לניחוש</label>
                <input value={hangmanAnswer} onChange={(e) => setHangmanAnswer(e.target.value)} style={{ ...fieldStyle, padding: '0.4rem 0.7rem' }} dir="rtl" />
              </div>
            )}

            {/* moralDilemma — הדילמה + הבחירות והשלכותיהן */}
            {puzzleType === 'moralDilemma' && (
              <div className="mt-3 flex flex-col gap-2">
                <label style={{ ...labelStyle, marginBottom: 0 }}>תיאור הדילמה</label>
                <textarea value={situation} onChange={(e) => setSituation(e.target.value)} rows={2} style={fieldStyle} />
                <span style={{ ...labelStyle, marginBottom: 0, marginTop: '0.4rem' }}>בחירות והשלכות</span>
                {moralChoices.map((mc, i) => (
                  <div key={i} className="flex flex-col gap-1 p-2 rounded" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-line-strong)' }}>
                    <input value={mc.text} onChange={(e) => setMoralChoices((arr) => arr.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)))} placeholder="הבחירה" style={{ ...fieldStyle, padding: '0.4rem 0.7rem' }} />
                    <textarea value={mc.consequence} onChange={(e) => setMoralChoices((arr) => arr.map((x, j) => (j === i ? { ...x, consequence: e.target.value } : x)))} placeholder="ההשלכה" rows={2} style={fieldStyle} />
                  </div>
                ))}
              </div>
            )}

            {/* finalQuiz — רצף שאלות הסיכום */}
            {puzzleType === 'finalQuiz' && (
              <div className="mt-3 flex flex-col gap-3">
                <span style={{ ...labelStyle, marginBottom: 0 }}>שאלות מבחן הסיכום</span>
                {quizQuestions.map((q, qi) => (
                  <div key={qi} className="flex flex-col gap-1 p-2 rounded" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-line-strong)' }}>
                    <input
                      value={q.question}
                      onChange={(e) => setQuizQuestions((arr) => arr.map((x, j) => (j === qi ? { ...x, question: e.target.value } : x)))}
                      placeholder="השאלה"
                      style={{ ...fieldStyle, padding: '0.4rem 0.7rem', fontWeight: 700 }}
                    />
                    {q.options.map((opt, oi) => (
                      <div key={oi} className="flex items-center gap-2">
                        <button
                          type="button"
                          role="radio"
                          aria-checked={oi === q.correctIndex}
                          aria-label={oi === q.correctIndex ? 'תשובה נכונה' : 'סמן כתשובה הנכונה'}
                          title={oi === q.correctIndex ? 'תשובה נכונה' : 'לחצו לסמן כתשובה הנכונה'}
                          onClick={() => setQuizQuestions((arr) => arr.map((x, j) => (j === qi ? { ...x, correctIndex: oi } : x)))}
                          style={{ fontSize: '1.1rem', width: '1.8rem', height: '1.8rem', border: 'none', background: 'transparent', cursor: 'pointer', display: 'grid', placeItems: 'center', flexShrink: 0 }}
                        >
                          {oi === q.correctIndex ? '✅' : '⬜'}
                        </button>
                        <input
                          value={opt}
                          onChange={(e) => setQuizQuestions((arr) => arr.map((x, j) => (j === qi ? { ...x, options: x.options.map((o, k) => (k === oi ? e.target.value : o)) } : x)))}
                          style={{ ...fieldStyle, padding: '0.4rem 0.7rem' }}
                        />
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            )}

            <div className="mt-3">
              <label style={labelStyle}>הסבר לתשובה נכונה</label>
              <textarea
                value={explCorrect}
                onChange={(e) => setExplCorrect(e.target.value)}
                rows={2}
                style={fieldStyle}
                placeholder="הסבר קצר שיוצג לתלמידים לאחר תשובה נכונה…"
              />
            </div>
            <div className="mt-3">
              <label style={labelStyle}>הסבר לתשובה שגויה</label>
              <textarea
                value={explIncorrect}
                onChange={(e) => setExplIncorrect(e.target.value)}
                rows={2}
                style={fieldStyle}
                placeholder="רמז או הסבר שיוצג לאחר תשובה שגויה…"
              />
            </div>
          </div>
        )}

        {/* פרומפט תמונה + thumbnail (בשקופית 1: פרומפט ותמונת העטיפה של השיעור) */}
        <div className="mb-4">
          <div className="flex items-center gap-2 mb-1">
            <label style={{ ...labelStyle, marginBottom: 0 }}>
              {fixedLab ? 'פרומפט לתמונת העטיפה (cover imagePrompt)' : 'פרומפט לתמונה (imagePrompt)'}
            </label>
            <button
              title={fixedLab ? 'שומר את פרומפט העטיפה ויוצר ממנו תמונה' : 'שומר את הפרומפט ויוצר ממנו תמונה'}
              disabled={regenerating || saving}
              onClick={generateFromPrompt}
              className="holo-button holo-button--staff holo-button--sm"
              style={{ padding: '0.2rem 0.6rem', fontSize: '0.75rem' }}
            >
              {regenerating ? 'יוצר…' : 'צור תמונה 🎨'}
            </button>
          </div>
          {fixedLab && (
            <p className="text-xs mb-2" style={{ color: 'var(--color-muted)' }}>
              התמונה שמייצגת את השיעור בפורטל ובספרייה (לשקופית 1 עצמה יש את רקע המעבדה הקבוע).
            </p>
          )}
          <div className="flex gap-3 items-start">
            {previewImageUrl && (
              <div className="relative shrink-0">
                <img
                  src={previewImageUrl}
                  alt={fixedLab ? 'תמונת עטיפה' : scene.title}
                  className="rounded-lg"
                  style={{
                    width: '7rem',
                    height: '4.2rem',
                    objectFit: 'cover',
                    border: '2px solid var(--color-ink)',
                    opacity: regenerating || editingImage ? 0.4 : 1,
                  }}
                />
                <button
                  title="צור תמונה מחדש"
                  disabled={regenerating}
                  onClick={() => onRegenerateImage(imageTargetId)}
                  className="holo-button holo-button--staff holo-button--sm mt-1 w-full"
                  style={{ padding: '0.25rem', fontSize: '0.75rem' }}
                >
                  {regenerating ? 'יוצר…' : 'צור מחדש 🔄'}
                </button>
              </div>
            )}
            <textarea
              value={imagePrompt}
              onChange={(e) => setImagePrompt(e.target.value)}
              rows={4}
              style={fieldStyle}
              placeholder={fixedLab ? 'English cover image prompt…' : 'English image prompt…'}
            />
          </div>

          {onEditImage && (
            <div className="mt-3 p-3 rounded-lg" style={panelAi}>
              <label style={{ ...labelStyle, marginBottom: '0.2rem' }}>
                {fixedLab ? '✨ עריכת תמונת העטיפה בעברית' : '✨ עריכת התמונה הקיימת בעברית'}
              </label>
              <p className="text-xs mb-2" style={{ color: 'var(--color-muted)', margin: '0 0 0.45rem' }}>
                {previewImageUrl
                  ? 'תאר/י בעברית מה לשנות — המערכת עורכת ישירות את התמונה הנוכחית ושומרת על הדמויות והקומפוזיציה.'
                  : 'תאר/י בעברית מה לצייר — הפרומפט והתמונה ייווצרו אוטומטית.'}
              </p>
              <div className="flex gap-2 items-center">
                <input
                  value={editInstruction}
                  onChange={(e) => setEditInstruction(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void applyHebrewImageEdit() } }}
                  disabled={editingImage || regenerating}
                  placeholder="למשל: החלף את השמיים ללילה, הוסף מפה עתיקה על השולחן, תאורה חמה יותר…"
                  style={{ ...fieldStyle, padding: '0.45rem 0.75rem', resize: 'none' }}
                />
                <button
                  type="button"
                  disabled={editingImage || regenerating || !editInstruction.trim()}
                  onClick={() => void applyHebrewImageEdit()}
                  className="holo-button holo-button--staff holo-button--sm shrink-0"
                  style={{ padding: '0.45rem 0.9rem', fontSize: '0.82rem', whiteSpace: 'nowrap' }}
                >
                  {editingImage ? 'עורך תמונה…' : 'ערוך תמונה ✨'}
                </button>
              </div>
              <div className="flex flex-wrap gap-1.5 mt-2">
                {QUICK_IMAGE_EDITS.map((chip) => (
                  <button
                    key={chip}
                    type="button"
                    disabled={editingImage || regenerating}
                    onClick={() => setEditInstruction((prev) => (prev.trim() ? `${prev.trim()}, ${chip}` : chip))}
                    className="holo-button holo-button--staff holo-button--sm"
                    style={{ padding: '0.18rem 0.55rem', fontSize: '0.72rem', fontWeight: 600 }}
                  >
                    + {chip}
                  </button>
                ))}
              </div>
              {editStatus && (
                <p role="status" className="text-xs mt-2 mb-0" style={{ color: 'var(--color-correct-text)', fontWeight: 700 }}>
                  {editStatus}
                </p>
              )}
            </div>
          )}
        </div>

        {error && (
          <p className="text-sm mb-3" style={{ ...panelWrong, padding: '0.45rem 0.8rem' }}>
            ⚠️ {error}
          </p>
        )}

        <div className="flex gap-3 justify-end">
          <button
            className="holo-button holo-button--staff"
            onClick={requestClose}
            disabled={saving}
          >
            ביטול
          </button>
          <button
            className="holo-button holo-button--staff font-bold"
            onClick={save}
            disabled={saving}
          >
            {saving ? 'שומר…' : 'שמור'}
          </button>
        </div>
      </div>
    </div>
  )
}
