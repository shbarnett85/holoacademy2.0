/* ──────────────────────────────────────────────────────────────────────────
   NarrationHeader — כותרת ההקראה הקולית בראש תיבת הטקסט (עמוד הסצנה ומסך הסיום).
   מופיעה רק בשיעורים שיש להם קריינות. לחיצה מפעילה/מכבה הקראה רציפה לאורך השיעור.
   ────────────────────────────────────────────────────────────────────────── */
import BrandIcon from '../../shared/ui/BrandIcon'

export interface NarrationHeaderProps {
  enabled: boolean
  playing: boolean
  onToggle: () => void
}

export default function NarrationHeader({ enabled, playing, onToggle }: NarrationHeaderProps) {
  return (
    <div className="holo-narration-header" data-narration-header>
      <button
        type="button"
        className={`holo-button holo-button--sm holo-narration-btn${enabled ? ' is-selected' : ''}${playing ? ' is-playing' : ''}`}
        onClick={(e) => { e.stopPropagation(); onToggle() }}
        aria-pressed={enabled}
        aria-label={enabled ? 'הקראה קולית פעילה — לחצו לכיבוי' : 'הקראה קולית — לחצו להפעלה'}
      >
        <span className="holo-narration-main">
          <BrandIcon name="voiceRead" size={22} strokeWidth={1.9} />
          <span>הקראה קולית</span>
        </span>
        <span className="holo-narration-state" aria-hidden="true">
          <span className="holo-narration-dot" />
          {enabled ? 'פעיל' : 'כבוי'}
        </span>
      </button>
    </div>
  )
}
