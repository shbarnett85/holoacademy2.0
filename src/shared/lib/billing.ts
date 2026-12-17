/* מנוי אישי למורה: המחירים, תקופת הניסיון, מצב המנוי וחישוב ההחזר. מקור אחד ללקוח ולשרת, בלי DOM ובלי Node.
   הכללים נקבעו על ידי המשתמש:
   · שני מנויים: חודשי (39 ₪ לחודש) ושנתי (29 ₪ לחודש, 348 ₪ בתשלום אחד לשנה). המחירים בלי מע"מ (עוסק פטור);
     כשיהיה מע"מ, המחיר יוצג כולל מע"מ, וזה המקום היחיד לשנות.
   · ניסיון חינם לפני התשלום הראשון.
   · מי שאין לו ניסיון או מנוי בתוקף לא יכול ליצור שיעורים חדשים. כל השאר נשאר פתוח: השיעורים הקיימים, הכיתות והתוצאות,
     והתלמידים ממשיכים לשחק.
   · ביטול של מנוי שנתי: החזר יחסי. כל חודש שכבר עבר מחושב מחדש לפי המחיר החודשי (39 ₪), והסכום הזה יורד מההחזר.
     גם חלק מחודש נחשב חודש: מי שמבטל אחרי שלושה שבועות מחויב על חודש אחד.
   · מי שאין לו ניסיון או מנוי בתוקף יכול להעתיק שיעור מהספרייה הציבורית, אבל לא לשלוח את העותק לתלמידים.
   · ביטול של מנוי חודשי: בלי החזר; המנוי נשאר בתוקף עד סוף החודש ששולם.
   בשלב הראשון המנוי הוא של מורה פרטי בלבד. בתי ספר אינם לקוחות עד שיתקבלו האישורים. */

export const BILLING = {
  trialDays: 14,
  monthly: 39,
  yearlyPerMonth: 29,
  yearly: 29 * 12,
  currency: '₪',
} as const

export type BillingPlan = 'monthly' | 'yearly'
/* trial: בניסיון (או שהניסיון נגמר ועוד אין מנוי) · active: מנוי ששולם · canceled: בוטל · comp: חשבון בלי תשלום שניתן ידנית */
export type SubscriptionStatus = 'trial' | 'active' | 'canceled' | 'comp'

export interface Subscription {
  status: SubscriptionStatus
  plan: BillingPlan | null
  trialEndsAt: string
  periodStart: string | null
  periodEnd: string | null
}

/* מה המורה יכול לעשות עכשיו. free: חשבון שאינו חייב במנוי (אורח, הדגמה, חשבון שניתן ידנית, או שהחיוב עוד לא הופעל) */
export type AccessState = 'free' | 'trial' | 'active' | 'ended'
export interface BillingAccess {
  state: AccessState
  canCreate: boolean
  plan: BillingPlan | null
  /* עד מתי: סוף הניסיון, או סוף התקופה ששולמה */
  until: string | null
  /* ימים שלמים שנשארו (מעוגל למעלה), לניסיון ולמנוי */
  daysLeft: number | null
}

const DAY_MS = 86_400_000
const daysLeft = (until: number, now: number): number => Math.max(0, Math.ceil((until - now) / DAY_MS))

export function accessOf(sub: Subscription | null, now: number): BillingAccess {
  if (!sub) return { state: 'free', canCreate: true, plan: null, until: null, daysLeft: null }
  if (sub.status === 'comp') return { state: 'free', canCreate: true, plan: null, until: null, daysLeft: null }
  /* מנוי ששולם, וגם מנוי חודשי שבוטל: בתוקף עד סוף התקופה ששולמה */
  const end = sub.periodEnd ? Date.parse(sub.periodEnd) : NaN
  if ((sub.status === 'active' || sub.status === 'canceled') && Number.isFinite(end) && end > now) {
    return { state: 'active', canCreate: true, plan: sub.plan, until: sub.periodEnd, daysLeft: daysLeft(end, now) }
  }
  const trialEnd = Date.parse(sub.trialEndsAt)
  if (sub.status === 'trial' && Number.isFinite(trialEnd) && trialEnd > now) {
    return { state: 'trial', canCreate: true, plan: null, until: sub.trialEndsAt, daysLeft: daysLeft(trialEnd, now) }
  }
  return { state: 'ended', canCreate: false, plan: sub.plan, until: sub.status === 'trial' ? sub.trialEndsAt : sub.periodEnd, daysLeft: 0 }
}

export const trialEnd = (startMs: number): string => new Date(startMs + BILLING.trialDays * DAY_MS).toISOString()

/* סוף התקופה ששולמה: חודש או שנה אחרי תחילתה, באותו יום בחודש (31 בינואר ועוד חודש: סוף פברואר) */
export function periodEndOf(plan: BillingPlan, startMs: number): string {
  const d = new Date(startMs)
  const months = plan === 'yearly' ? 12 : 1
  const day = d.getUTCDate()
  const out = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months, 1, d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds()))
  const last = new Date(Date.UTC(out.getUTCFullYear(), out.getUTCMonth() + 1, 0)).getUTCDate()
  out.setUTCDate(Math.min(day, last))
  return out.toISOString()
}

/* התאריך שבו מסתיימים n חודשים מתחילת התקופה (אותו יום בחודש; 31 בינואר ועוד חודש: סוף פברואר) */
function monthMark(startMs: number, n: number): number {
  const a = new Date(startMs)
  const anchor = new Date(Date.UTC(a.getUTCFullYear(), a.getUTCMonth() + n, 1, a.getUTCHours(), a.getUTCMinutes(), a.getUTCSeconds()))
  const last = new Date(Date.UTC(anchor.getUTCFullYear(), anchor.getUTCMonth() + 1, 0)).getUTCDate()
  anchor.setUTCDate(Math.min(a.getUTCDate(), last))
  return anchor.getTime()
}
/* חודשים שעברו מתחילת התקופה ועד רגע הביטול. גם חלק מחודש נחשב חודש (לבקשת המשתמש): שלושה שבועות הם חודש אחד,
   חמישה חודשים ויום הם שישה. בדיוק חמישה חודשים הם חמישה */
export function monthsUsed(startMs: number, atMs: number): number {
  if (atMs <= startMs) return 0
  const a = new Date(startMs), b = new Date(atMs)
  let months = Math.max(0, (b.getUTCFullYear() - a.getUTCFullYear()) * 12 + (b.getUTCMonth() - a.getUTCMonth()) - 1)
  while (monthMark(startMs, months) < atMs) months++
  return months
}

/* ההחזר בביטול של מנוי שנתי: מה ששולם, פחות החודשים שעברו לפי המחיר החודשי. לא יורד מתחת לאפס */
export interface YearlyRefund { paid: number; months: number; charged: number; refund: number }
export function yearlyRefund(periodStartMs: number, cancelAtMs: number, paid: number = BILLING.yearly): YearlyRefund {
  const months = Math.min(12, monthsUsed(periodStartMs, cancelAtMs))
  const charged = months * BILLING.monthly
  return { paid, months, charged, refund: Math.max(0, paid - charged) }
}

/* ── הטקסט של מסך המנוי ושל ההודעות (עברית, בלשון רבים) ── */
const money = (n: number): string => `${n} ${BILLING.currency}`
const days = (n: number): string => (n === 1 ? 'יום אחד' : `${n} ימים`)
export const BILLING_TEXT = {
  pageQuestion: 'מה מצב המנוי שלכם?',
  planName: (p: BillingPlan): string => (p === 'yearly' ? 'מנוי שנתי' : 'מנוי חודשי'),
  planPrice: (p: BillingPlan): string => (p === 'yearly' ? `${money(BILLING.yearlyPerMonth)} לחודש` : `${money(BILLING.monthly)} לחודש`),
  planNote: (p: BillingPlan): string => (p === 'yearly' ? `${money(BILLING.yearly)} בתשלום אחד לשנה` : 'תשלום בכל חודש'),
  /* באחוזים (לבקשת המשתמש: 120 ₪ נשמע פחות מאותו חיסכון באחוזים). מעוגל כלפי מטה, כדי לא להבטיח יותר ממה שיש: 120 מתוך 468 = 25.6% */
  yearlySaving: `חיסכון של ${Math.floor((1 - BILLING.yearly / (BILLING.monthly * 12)) * 100)}%`,
  trialLine: `ניסיון חינם של ${BILLING.trialDays} יום, לפני התשלום הראשון`,
  choose: (p: BillingPlan): string => (p === 'yearly' ? 'מעבר למנוי שנתי' : 'מעבר למנוי חודשי'),
  cancel: 'ביטול המנוי',
  cancelConfirm: 'אישור הביטול',
  back: 'חזרה',
  sentence: (a: BillingAccess, dateText: string | null): string => {
    if (a.state === 'free') return 'החשבון הזה אינו חייב במנוי.'
    if (a.state === 'trial') return `אתם בתקופת הניסיון. נשארו ${days(a.daysLeft ?? 0)}, עד ${dateText}.`
    if (a.state === 'active') return `יש לכם ${a.plan === 'yearly' ? 'מנוי שנתי' : 'מנוי חודשי'}, בתוקף עד ${dateText}.`
    return a.plan ? 'המנוי הסתיים. אפשר לחדש אותו בכל רגע.' : 'תקופת הניסיון הסתיימה. כדי ליצור שיעורים חדשים צריך מנוי.'
  },
  endedWhatStays: 'השיעורים שכבר יצרתם, הכיתות והתוצאות נשארים פתוחים, והתלמידים ממשיכים לשחק. רק יצירה של שיעורים חדשים מחכה למנוי.',
  paymentsSoon: 'התשלום באתר עוד לא נפתח. נעדכן כאן כשאפשר יהיה לבחור מנוי.',
  refundYearly: (r: YearlyRefund): string =>
    r.refund > 0
      ? `שילמתם ${money(r.paid)} לשנה. ${r.months === 1 ? 'עבר חודש אחד' : `עברו ${r.months} חודשים`} (גם חלק מחודש נחשב חודש), שמחושבים לפי המחיר החודשי (${money(r.charged)}), ולכן בקשת ההחזר בסך ${money(r.refund)} תירשם ותבוצע לחשבון התשלום תוך עד 5 ימי עסקים יחד עם מסמך זיכוי למייל. המנוי יסתיים מיד.`
      : `שילמתם ${money(r.paid)} לשנה. עברו ${r.months} חודשים (גם חלק מחודש נחשב חודש), שמחושבים לפי המחיר החודשי (${money(r.charged)}), ולכן אין החזר. המנוי יסתיים מיד.`,
  refundMonthly: (dateText: string): string => `במנוי חודשי אין החזר. המנוי יישאר בתוקף עד ${dateText}, ולא יחודש.`,
  canceledMonthly: (dateText: string): string => `המנוי בוטל ולא יחודש. הוא בתוקף עד ${dateText}.`,
  errNeedsPlan: 'תקופת הניסיון הסתיימה, ולכן אי אפשר ליצור שיעור חדש. השיעורים הקיימים נשארים פתוחים. אפשר לבחור מנוי במסך "המנוי שלי".',
  errShareCopy: 'שיעור שהועתק מהספרייה הציבורית אפשר לשלוח לתלמידים רק בתקופת הניסיון או עם מנוי. אפשר לבחור מנוי במסך "המנוי שלי".',
  errNoPayments: 'התשלום באתר עוד לא נפתח.',
  errBadPlan: 'סוג המנוי אינו תקין.',
  errNothingToCancel: 'אין מנוי פעיל לבטל.',
  errUnavailable: 'מסך המנוי אינו זמין כרגע. נסו שוב בעוד רגע.',
  myPlanLink: 'המנוי שלי',
} as const
