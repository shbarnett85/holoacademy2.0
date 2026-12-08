/* ──────────────────────────────────────────────────────────────────────────
   HoloSpeechBubble — בועת דיבור של ד"ר הולו בתוך תיבת הטקסט (עמוד הסצנה ומסך הסיום),
   עם כיתוב קטן "ד״ר הולו" בראשה וזנב בועה הפונה לעבר ד"ר הולו / עמוד התמונה.
   ────────────────────────────────────────────────────────────────────────── */
import DrHoloEmblem from '../../shared/ui/DrHoloEmblem'

export interface HoloSpeechBubbleProps {
  text: string
  /** compact = מסך סיום (גודל טקסט קומפקטי יותר) */
  compact?: boolean
  storyFont?: boolean
}

export default function HoloSpeechBubble({ text, compact = false, storyFont = false }: HoloSpeechBubbleProps) {
  return (
    <div
      data-holo-bubble
      className={`holo-speech-bubble${compact ? ' holo-speech-bubble--compact' : ''}`}
    >
      <div className="holo-speech-bubble__head">
        <DrHoloEmblem size={compact ? 15 : 17} />
        <span>ד״ר הולו</span>
      </div>
      <p
        className={compact
          ? (storyFont ? 'holo-story-font holo-speech-bubble__text' : 'holo-speech-bubble__text')
          : 'text-lg leading-relaxed holo-speech-bubble__text'}
      >
        {text}
      </p>
    </div>
  )
}
