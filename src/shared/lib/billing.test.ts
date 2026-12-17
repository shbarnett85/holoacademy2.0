import { describe, expect, it } from 'vitest'
import { accessOf, BILLING, BILLING_TEXT, monthsUsed, periodEndOf, trialEnd, yearlyRefund, type Subscription } from './billing'

const T = (iso: string) => Date.parse(iso)
const sub = (o: Partial<Subscription>): Subscription => ({ status: 'trial', plan: null, trialEndsAt: '2027-01-15T10:00:00.000Z', periodStart: null, periodEnd: null, ...o })

describe('המחירים', () => {
  it('חודשי 39, שנתי 29 לחודש (348 לשנה), ניסיון של 14 יום', () => {
    expect(BILLING.monthly).toBe(39)
    expect(BILLING.yearlyPerMonth).toBe(29)
    expect(BILLING.yearly).toBe(348)
    expect(BILLING.trialDays).toBe(14)
    expect(BILLING_TEXT.yearlySaving).toBe('חיסכון של 25%')
  })
})

describe('accessOf — מה המורה יכול לעשות עכשיו', () => {
  it('בלי רשומת מנוי, וחשבון שניתן ידנית: אין חובת מנוי', () => {
    expect(accessOf(null, T('2027-01-01T00:00:00Z'))).toMatchObject({ state: 'free', canCreate: true })
    expect(accessOf(sub({ status: 'comp' }), T('2030-01-01T00:00:00Z'))).toMatchObject({ state: 'free', canCreate: true })
  })
  it('בתקופת הניסיון: אפשר ליצור, עם מספר הימים שנשארו (מעוגל למעלה)', () => {
    const a = accessOf(sub({}), T('2027-01-12T09:00:00Z'))
    expect(a).toMatchObject({ state: 'trial', canCreate: true, until: '2027-01-15T10:00:00.000Z' })
    expect(a.daysLeft).toBe(4)
    expect(accessOf(sub({}), T('2027-01-15T09:59:00Z')).daysLeft).toBe(1)
  })
  it('הניסיון נגמר ואין מנוי: אי אפשר ליצור שיעורים חדשים', () => {
    expect(accessOf(sub({}), T('2027-01-15T10:00:00Z'))).toMatchObject({ state: 'ended', canCreate: false, plan: null })
  })
  it('מנוי ששולם: בתוקף עד סוף התקופה, גם אחרי שהניסיון נגמר', () => {
    const paid = sub({ status: 'active', plan: 'yearly', periodStart: '2027-01-10T00:00:00.000Z', periodEnd: '2028-01-10T00:00:00.000Z' })
    expect(accessOf(paid, T('2027-06-01T00:00:00Z'))).toMatchObject({ state: 'active', canCreate: true, plan: 'yearly' })
    expect(accessOf(paid, T('2028-01-10T00:00:00Z'))).toMatchObject({ state: 'ended', canCreate: false, plan: 'yearly' })
  })
  it('מנוי חודשי שבוטל נשאר בתוקף עד סוף החודש ששולם; מנוי שנתי שבוטל (התקופה נסגרה) מסתיים מיד', () => {
    const monthly = sub({ status: 'canceled', plan: 'monthly', periodStart: '2027-03-01T00:00:00.000Z', periodEnd: '2027-04-01T00:00:00.000Z' })
    expect(accessOf(monthly, T('2027-03-20T00:00:00Z')).canCreate).toBe(true)
    expect(accessOf(monthly, T('2027-04-02T00:00:00Z')).canCreate).toBe(false)
    const yearly = sub({ status: 'canceled', plan: 'yearly', periodStart: '2027-03-01T00:00:00.000Z', periodEnd: '2027-06-10T00:00:00.000Z' })
    expect(accessOf(yearly, T('2027-06-10T00:00:01Z')).canCreate).toBe(false)
  })
})

describe('תקופות', () => {
  it('סוף הניסיון: 14 יום מההתחלה', () => {
    expect(trialEnd(T('2027-01-01T08:00:00Z'))).toBe('2027-01-15T08:00:00.000Z')
  })
  it('סוף התקופה: חודש או שנה, באותו יום בחודש; 31 בינואר ועוד חודש: סוף פברואר', () => {
    expect(periodEndOf('monthly', T('2027-03-10T12:00:00Z'))).toBe('2027-04-10T12:00:00.000Z')
    expect(periodEndOf('yearly', T('2027-03-10T12:00:00Z'))).toBe('2028-03-10T12:00:00.000Z')
    expect(periodEndOf('monthly', T('2027-01-31T12:00:00Z'))).toBe('2027-02-28T12:00:00.000Z')
    expect(periodEndOf('yearly', T('2028-02-29T12:00:00Z'))).toBe('2029-02-28T12:00:00.000Z')
  })
  it('חודשים שעברו: גם חלק מחודש נחשב חודש', () => {
    const s = T('2027-01-10T12:00:00Z')
    expect(monthsUsed(s, T('2027-01-10T12:00:00Z'))).toBe(0)
    expect(monthsUsed(s, T('2027-01-10T12:00:01Z'))).toBe(1)
    expect(monthsUsed(s, T('2027-01-31T00:00:00Z'))).toBe(1)
    expect(monthsUsed(s, T('2027-02-10T12:00:00Z'))).toBe(1)
    expect(monthsUsed(s, T('2027-02-10T12:00:01Z'))).toBe(2)
    expect(monthsUsed(s, T('2027-06-25T00:00:00Z'))).toBe(6)
    expect(monthsUsed(s, T('2028-01-10T12:00:00Z'))).toBe(12)
    expect(monthsUsed(T('2027-01-31T00:00:00Z'), T('2027-02-28T00:00:00Z'))).toBe(1)
    expect(monthsUsed(T('2027-01-31T00:00:00Z'), T('2027-03-01T00:00:00Z'))).toBe(2)
  })
})

describe('yearlyRefund — החזר יחסי במנוי שנתי', () => {
  const s = T('2027-01-10T12:00:00Z')
  it('כל חודש שעבר מחושב לפי 39, ויורד ממה ששולם (348)', () => {
    expect(yearlyRefund(s, T('2027-01-20T00:00:00Z'))).toEqual({ paid: 348, months: 1, charged: 39, refund: 309 })
    expect(yearlyRefund(s, T('2027-02-15T00:00:00Z'))).toEqual({ paid: 348, months: 2, charged: 78, refund: 270 })
    expect(yearlyRefund(s, T('2027-06-10T12:00:00Z'))).toEqual({ paid: 348, months: 5, charged: 195, refund: 153 })
    expect(yearlyRefund(s, T('2027-06-25T00:00:00Z'))).toEqual({ paid: 348, months: 6, charged: 234, refund: 114 })
    expect(yearlyRefund(s, T('2027-09-10T12:00:00Z'))).toEqual({ paid: 348, months: 8, charged: 312, refund: 36 })
  })
  it('מהחודש התשיעי אין החזר (9 × 39 = 351 > 348), ולא יוצא סכום שלילי', () => {
    expect(yearlyRefund(s, T('2027-09-11T00:00:00Z'))).toEqual({ paid: 348, months: 9, charged: 351, refund: 0 })
    expect(yearlyRefund(s, T('2029-01-01T00:00:00Z')).refund).toBe(0)
  })
  it('המשפט למורה מסביר את החישוב', () => {
    expect(BILLING_TEXT.refundYearly(yearlyRefund(s, T('2027-06-25T00:00:00Z')))).toBe('שילמתם 348 ₪ לשנה. עברו 6 חודשים (גם חלק מחודש נחשב חודש), שמחושבים לפי המחיר החודשי (234 ₪), ולכן בקשת ההחזר בסך 114 ₪ תירשם ותבוצע לחשבון התשלום תוך עד 5 ימי עסקים יחד עם מסמך זיכוי למייל. המנוי יסתיים מיד.')
    expect(BILLING_TEXT.refundYearly(yearlyRefund(s, T('2027-01-20T00:00:00Z')))).toContain('עבר חודש אחד')
  })
})
