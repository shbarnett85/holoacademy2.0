/* האם להציג למורה את הקישור "המנוי שלי" בסרגל העליון: רק כשהחיוב פעיל באתר והחשבון חייב במנוי.
   מורה אורח, מנהל-על, ארגון הדגמה, וכל חשבון כשהחיוב כבוי: בלי קישור. תלמידים לא רואים את הסרגל הזה בכלל.
   התשובה נשמרת 5 דקות לכל חשבון, כדי שהסרגל לא ישאל את השרת בכל מעבר בין מסכים. כשל בבקשה: בלי קישור. */
import { useEffect, useState } from 'react'
import { apiFetch } from './api'

const FRESH_MS = 300_000
let cached: { key: string; at: number; show: Promise<boolean> } | null = null

function billable(key: string): Promise<boolean> {
  if (cached && cached.key === key && Date.now() - cached.at < FRESH_MS) return cached.show
  const show = apiFetch('/api/billing/me')
    .then(async (res) => {
      if (!res.ok) return false
      const body = (await res.json().catch(() => null)) as { data?: { enforced?: boolean; state?: string } } | null
      return body?.data?.enforced === true && body.data.state !== 'free'
    })
    .catch(() => false)
  cached = { key, at: Date.now(), show }
  return show
}

/* userKey: המזהה של המורה המחובר; בלי מזהה (לא מחובר) אין קישור ואין בקשה */
export function useShowBillingLink(userKey: string | null | undefined): boolean {
  const [show, setShow] = useState(false)
  useEffect(() => {
    if (!userKey) return
    let alive = true
    void billable(userKey).then((v) => { if (alive) setShow(v) })
    return () => { alive = false }
  }, [userKey])
  return !!userKey && show
}
