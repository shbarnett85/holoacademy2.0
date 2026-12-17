import { afterEach, describe, expect, it } from 'vitest'
import { isAllowedImageUrl, isSafeStoredImageUrl } from './storage.js'

describe('storage SSRF protection', () => {
  const prevSupa = process.env.SUPABASE_URL
  afterEach(() => {
    if (prevSupa === undefined) delete process.env.SUPABASE_URL
    else process.env.SUPABASE_URL = prevSupa
  })

  it('allows only HTTPS URLs from Supabase Storage or Cloudinary', () => {
    process.env.SUPABASE_URL = 'https://icgwmjjgnlozuyanqipw.supabase.co'
    expect(isAllowedImageUrl('https://icgwmjjgnlozuyanqipw.supabase.co/storage/v1/object/public/quest-images/a.png')).toBe(true)
    expect(isAllowedImageUrl('https://res.cloudinary.com/demo/image/upload/v1/a.png')).toBe(true)

    expect(isAllowedImageUrl('http://169.254.169.254/latest/meta-data/')).toBe(false)
    expect(isAllowedImageUrl('http://127.0.0.1:3001/api/health')).toBe(false)
    expect(isAllowedImageUrl('https://evil.example.com/a.png')).toBe(false)
    expect(isAllowedImageUrl('http://res.cloudinary.com/demo/a.png')).toBe(false)
    expect(isAllowedImageUrl('file:///etc/passwd')).toBe(false)
  })

  it('isSafeStoredImageUrl also permits safe relative asset paths without traversal', () => {
    process.env.SUPABASE_URL = 'https://icgwmjjgnlozuyanqipw.supabase.co'
    expect(isSafeStoredImageUrl('/lab/opening.webp')).toBe(true)
    expect(isSafeStoredImageUrl('//evil.example.com/x.png')).toBe(false)
    expect(isSafeStoredImageUrl('/lab/../../etc/passwd')).toBe(false)
    expect(isSafeStoredImageUrl('https://evil.example.com/x.png')).toBe(false)
  })
})
