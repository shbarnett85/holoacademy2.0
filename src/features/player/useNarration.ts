import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { useSoundSettings } from '../../shared/lib/sound'

/* ── מצב קריינות רציף בין עמודי השיעור (כולל מסך הסיום) ───────────────────────
   ברגע שהתלמיד מדליק "האזן לקריינות", הקריינות ממשיכה אוטומטית בכל סצנה ובמסך
   הסיום, ונעצרת רק בלחיצה על כיבוי (או בהשתקה/פתיחת אתגר). */

const STORAGE_KEY = 'holo_narration_enabled'
const isBrowser = typeof window !== 'undefined'

function loadEnabled(): boolean {
  if (!isBrowser) return false
  try { return sessionStorage.getItem(STORAGE_KEY) === '1' } catch { return false }
}

let enabled = loadEnabled()
const listeners = new Set<() => void>()

function emit() { listeners.forEach((l) => l()) }

function setNarrationEnabled(next: boolean) {
  enabled = next
  if (isBrowser) {
    try { sessionStorage.setItem(STORAGE_KEY, next ? '1' : '0') } catch { /* noop */ }
  }
  emit()
}

function subscribe(cb: () => void) {
  listeners.add(cb)
  return () => { listeners.delete(cb) }
}

export function useNarration(audioUrl: string | undefined, opts: { active?: boolean } = {}) {
  const active = opts.active ?? true
  const isOn = useSyncExternalStore(subscribe, () => enabled, () => false)
  const { muted: soundMuted, volume: soundVolume } = useSoundSettings()
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const playedUrlRef = useRef<string | null>(null)
  const [playing, setPlaying] = useState(false)

  const stopAudio = useCallback(() => {
    const el = audioRef.current
    if (el) {
      el.pause()
      el.currentTime = 0
      audioRef.current = null
    }
    setPlaying(false)
  }, [])

  /* ניקוי בהחלפת קובץ אודיו או יציאה מהמסך */
  useEffect(() => {
    playedUrlRef.current = null
    stopAudio()
    return () => stopAudio()
  }, [audioUrl, stopAudio])

  /* סנכרון השתקה ועוצמת שמע עם הגדרות המערכת */
  useEffect(() => {
    const el = audioRef.current
    if (!el) return
    el.muted = soundMuted
    el.volume = soundVolume
  }, [soundMuted, soundVolume])

  /* השמעה אוטומטית כשמצב הקריינות דלוק והעמוד פעיל, והשהיה כשנפתח אתגר */
  useEffect(() => {
    if (!isOn || !audioUrl) {
      stopAudio()
      return
    }
    if (!active) {
      if (audioRef.current && !audioRef.current.paused) {
        audioRef.current.pause()
        setPlaying(false)
      }
      return
    }
    /* מונע ניגון מחדש של אותה סצנה אחרי שהקריינות כבר הסתיימה בה */
    if (playedUrlRef.current === audioUrl) return
    playedUrlRef.current = audioUrl

    const el = new Audio(audioUrl)
    el.muted = soundMuted
    el.volume = soundVolume
    el.onended = () => setPlaying(false)
    el.onerror = () => setPlaying(false)
    audioRef.current = el
    void el.play().then(() => setPlaying(true)).catch(() => setPlaying(false))
  }, [isOn, active, audioUrl, soundMuted, soundVolume, stopAudio])

  const toggle = useCallback(() => {
    if (!audioUrl) return
    if (enabled) {
      setNarrationEnabled(false)
      stopAudio()
      return
    }
    /* הפעלה ישירה מתוך הלחיצה (user gesture) כדי שהדפדפן יאשר השמעה מיד וגם בדפים הבאים */
    setNarrationEnabled(true)
    stopAudio()
    playedUrlRef.current = audioUrl
    const el = new Audio(audioUrl)
    el.muted = soundMuted
    el.volume = soundVolume
    el.onended = () => setPlaying(false)
    el.onerror = () => setPlaying(false)
    audioRef.current = el
    void el.play().then(() => setPlaying(true)).catch(() => setPlaying(false))
  }, [audioUrl, soundMuted, soundVolume, stopAudio])

  return { enabled: isOn, playing, toggle }
}
