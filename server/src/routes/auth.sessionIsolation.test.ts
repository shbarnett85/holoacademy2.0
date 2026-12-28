/* בידוד התחברויות: שתי בקשות שמגיעות יחד לעולם לא מקבלות זו את ה-session של זו.
   רץ מול ספריית Supabase האמיתית (לא mock) ושרת אימות מדומה מקומי, כי התקלה הייתה בתוך הספרייה:
   קליינט אחד משותף מאחד רענונים מקבילים ומחזיר לכולם את התוצאה של הבקשה הראשונה. */
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { startApp, call } from '../test-utils/httpHarness.js'

vi.mock('../lib/activeColumn.js', () => ({
  hasCanShare: async () => false,
  hasApprovalStatus: async () => false,
  hasIsActive: async () => true,
  isSchemaMissingError: () => false,
}))
vi.mock('../middleware/rateLimit.js', () => ({
  rateLimitByIp: () => (_req: unknown, _res: unknown, next: () => void) => next(),
  recordFailure: () => {}, isLocked: () => false, RATE_LIMIT_MESSAGE: 'rate',
}))
vi.mock('../lib/log.js', () => ({ info: () => {}, warn: () => {}, error: () => {}, debug: () => {}, logger: {} }))

const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url')
const jwtFor = (sub: string) => `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub, exp: Math.floor(Date.now() / 1000) + 3600 })}.sig`
const ownerOf = (accessToken: unknown) =>
  typeof accessToken === 'string' ? (JSON.parse(Buffer.from(accessToken.split('.')[1], 'base64url').toString()) as { sub: string }).sub : null

/* אילו אסימוני רענון הגיעו בפועל לשרת האימות */
const refreshed: string[] = []
let app: Awaited<ReturnType<typeof startApp>>
let authServer: http.Server

beforeAll(async () => {
  authServer = http.createServer((req, res) => {
    let raw = ''
    req.on('data', (d) => { raw += d })
    req.on('end', () => {
      res.setHeader('content-type', 'application/json')
      const url = new URL(req.url ?? '/', 'http://x')
      if (url.pathname === '/rest/v1/users') {
        const id = (url.searchParams.get('auth_id') ?? url.searchParams.get('id') ?? '').replace(/^eq\./, '')
        const row = { id, name: id, role: 'teacher', school_id: null, is_active: true }
        const single = (req.headers.accept ?? '').includes('pgrst.object')
        res.end(JSON.stringify(single ? row : [row]))
        return
      }
      const body = JSON.parse(raw || '{}') as { refresh_token?: string; email?: string }
      if (body.refresh_token) refreshed.push(body.refresh_token)
      const who = /^(?:refresh-)?(teacher-\w+)/.exec(body.refresh_token ?? body.email ?? '')?.[1]
      /* השהיה כמו רשת אמיתית: מבטיחה ששתי הבקשות באוויר באותו זמן */
      setTimeout(() => {
        if (!who) { res.statusCode = 400; res.end(JSON.stringify({ code: 'refresh_token_not_found', msg: 'Invalid Refresh Token' })); return }
        res.end(JSON.stringify({ access_token: jwtFor(who), refresh_token: `next-${who}`, token_type: 'bearer', expires_in: 3600, user: { id: who, email: `${who}@example.test` } }))
      }, 80)
    })
  })
  await new Promise<void>((r) => authServer.listen(0, '127.0.0.1', r))
  vi.stubEnv('SUPABASE_URL', `http://127.0.0.1:${(authServer.address() as AddressInfo).port}`)
  vi.stubEnv('SUPABASE_ANON_KEY', 'anon-test')
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'service-test')
  /* ייבוא דינמי: lib/supabase.ts קורא את משתני הסביבה בזמן הטעינה */
  const { authRouter } = await import('./auth.js')
  app = await startApp((a) => a.use('/api', authRouter))
})
afterAll(async () => {
  await app?.close()
  await new Promise<void>((r) => authServer.close(() => r()))
  vi.unstubAllEnvs()
})
beforeEach(() => { refreshed.length = 0 })

const refresh = (refresh_token: string) => call(app.base, 'POST', '/api/auth/refresh', { body: { refresh_token } })
const login = (email: string) => call(app.base, 'POST', '/api/auth/staff-login', { body: { email, password: 'x' } })

describe('בידוד התחברויות בין מורים', () => {
  it('מורים שמרעננים יחד — כל אחד מקבל את ההתחברות שלו', async () => {
    const names = ['teacher-a', 'teacher-b', 'teacher-c', 'teacher-d']
    const results = await Promise.all(names.map((n) => refresh('refresh-' + n)))
    expect(results.map((r) => r.status)).toEqual([200, 200, 200, 200])
    expect(results.map((r) => ownerOf(r.json.access_token))).toEqual(names)
    expect(results.map((r) => r.json.refresh_token)).toEqual(names.map((n) => 'next-' + n))
    expect([...refreshed].sort()).toEqual(names.map((n) => 'refresh-' + n))
  })

  it('אסימון לא תקף שמגיע יחד עם אסימון תקף נדחה ולא מקבל התחברות של מישהו אחר', async () => {
    const [ok, bad] = await Promise.all([refresh('refresh-teacher-a'), refresh('garbage')])
    expect(ok.status).toBe(200)
    expect(ownerOf(ok.json.access_token)).toBe('teacher-a')
    expect(bad.status).toBe(401)
    expect(bad.json.access_token).toBeUndefined()
  })

  it('כניסה עם סיסמה במקביל לרענון של מורה אחר — כל אחד מקבל את שלו', async () => {
    const [a, b, c] = await Promise.all([login('teacher-a@example.test'), refresh('refresh-teacher-b'), login('teacher-c@example.test')])
    expect(ownerOf((a.json.session as { access_token?: string }).access_token)).toBe('teacher-a')
    expect(ownerOf(b.json.access_token)).toBe('teacher-b')
    expect(ownerOf((c.json.session as { access_token?: string }).access_token)).toBe('teacher-c')
  })
})

describe('שומר קוד: אין קליינט התחברות משותף בשרת החי', () => {
  it('supabaseAnon משמש רק סקריפטים ובדיקות', () => {
    const src = join(import.meta.dirname, '..')
    const offenders = (readdirSync(src, { recursive: true }) as string[])
      .map((f) => f.replaceAll('\\', '/'))
      .filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts') && !f.startsWith('scripts/') && !f.startsWith('test-utils/') && f !== 'lib/supabase.ts')
      .filter((f) => /\bsupabaseAnon\b/.test(readFileSync(join(src, f), 'utf8')))
    expect(offenders).toEqual([])
  })
})
