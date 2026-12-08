import { Component, type ReactNode } from 'react'

interface Props {
  onSkip: () => void
  children: ReactNode
}

interface State {
  hasError: boolean
}

/* ErrorBoundary מקומי סביב אתגר בודד — תקלה באתגר אחד לא זורקת את התלמיד מהשיעור כולו,
   אלא מאפשרת לדלג על האתגר התקול ולהמשיך בסיפור בלי לאבד גבישים והתקדמות. */
export default class ChallengeErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false }

  static getDerivedStateFromError(): State {
    return { hasError: true }
  }

  componentDidCatch(err: unknown) {
    console.error('[ChallengeErrorBoundary] תקלה באתגר:', err)
  }

  render() {
    if (!this.state.hasError) return this.props.children
    return (
      <div
        dir="rtl"
        role="alert"
        className="holo-panel text-center"
        style={{ width: '100%', maxWidth: '28rem', padding: '1.75rem 1.5rem' }}
      >
        <div style={{ fontSize: '2.2rem', marginBottom: 8 }}>🛠️</div>
        <h3 style={{ fontSize: '1.15rem', fontWeight: 800, color: 'var(--color-ink)', margin: '0 0 8px' }}>
          האתגר הזה נתקל בתקלה זמנית
        </h3>
        <p style={{ fontSize: '0.95rem', color: 'var(--color-muted)', margin: '0 0 18px', lineHeight: 1.6 }}>
          אל דאגה — ההתקדמות שלכם שמורה. אפשר לדלג על האתגר ולהמשיך בסיפור.
        </p>
        <button
          type="button"
          className="holo-button"
          style={{ padding: '0.75rem 1.8rem', fontSize: '1rem', fontWeight: 700 }}
          onClick={() => {
            this.setState({ hasError: false })
            this.props.onSkip()
          }}
        >
          דלגו על האתגר ←
        </button>
      </div>
    )
  }
}
