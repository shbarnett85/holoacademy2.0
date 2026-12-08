/* ──────────────────────────────────────────────────────────────────────────
   HoloSpeechBubble — בועת דיבור של ד"ר הולו בתוך תיבת הטקסט (עמוד הסצנה ומסך הסיום),
   עם כיתוב קטן "ד״ר הולו" בראשה וזנב בועה הפונה לעבר ד"ר הולו / עמוד התמונה.
   ────────────────────────────────────────────────────────────────────────── */
import DrHoloEmblem from '../../shared/ui/DrHoloEmblem'
import { MathText } from '../../shared/ui/MathText'

export interface HoloSpeechBubbleProps {
  text: string
  /** compact = מסך סיום (גודל טקסט קומפקטי יותר) */
  compact?: boolean
  storyFont?: boolean
}

export default function HoloSpeechBubble({ text, compact = false, storyFont = false }: HoloSpeechBubbleProps) {
  const textClass = [
    storyFont ? 'holo-story-font' : '',
    compact ? '' : 'text-lg leading-relaxed',
    'holo-speech-bubble__text',
  ].filter(Boolean).join(' ')
  return (
    <div
      data-holo-bubble
      className={`holo-speech-bubble${compact ? ' holo-speech-bubble--compact' : ''}`}
    >
      <div className="holo-speech-bubble__head">
        <DrHoloEmblem size={compact ? 15 : 17} />
        <span>ד״ר הולו</span>
      </div>
      <p className={textClass}>
        <MathText text={text} />
      </p>
    </div>
  )
}
