/* סגירה של חלון כניסה (לבקשת המשתמש, במקום הקישור "ביטול"): איקס בעיגול בפינת החלון, באותו גודל כמו הכפתור "?"
   שמעל ד"ר הולו (50 פיקסלים). המקום והגודל ב-index.css (.entry-close); החלון עצמו הוא .entry-panel.
   בקובץ נפרד מ-EntryShell, כי גם עמוד הפתיחה משתמש בו, ו-EntryShell מייבא את עמוד הפתיחה. */
export default function EntryClose({ onClose, staff }: { onClose: () => void; staff?: boolean }) {
  return (
    <button type="button" onClick={onClose} className={`holo-button entry-close${staff ? ' holo-button--staff' : ''}`} aria-label="סגירה" title="סגירה" data-entry-close>
      <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
        <path d="M6 6l12 12M18 6L6 18" fill="none" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" />
      </svg>
    </button>
  )
}
