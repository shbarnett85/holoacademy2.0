import { useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { paginate } from '../../shared/lib/scenePages'

/* ──────────────────────────────────────────────────────────────────────────
   useScenePages — מחלק את טקסט הסצנה (נרטיב + בועת הדיבור של ד״ר הולו) לעמודים
   לפי **גובה מוצג אמיתי** של תיבת הטקסט, כך שהתיבה לעולם לא גוללת והבועה לא נחתכת.
   · מודד בתוך DOM נסתר עם אותה בועת דיבור (`.holo-speech-bubble`) ואותו גופן בדיוק.
   · מחשב מחדש כשהתיבה משנה גודל (חלון/סיבוב טלפון) וכשהגופנים נטענו.
   ────────────────────────────────────────────────────────────────────────── */
const SAFETY_PX = 2 /* סבילות עיגול: לא ממלאים עד הפיקסל האחרון */

export interface ScenePage {
  narrative: string
  holo?: string
}

interface PagesState { key: string; pages: ScenePage[] }

function fallbackPages(narrative: string, holo?: string): ScenePage[] {
  return [{ narrative, ...(holo ? { holo } : {}) }]
}

export function useScenePages(
  narrative: string,
  drHoloDialog: string | null | undefined,
  areaRef: RefObject<HTMLElement | null>,
  enabled = true,
): ScenePage[] {
  const narr = narrative.trim()
  const holo = drHoloDialog?.trim() || undefined
  const contentKey = `${narr}\u0002${holo ?? ''}`
  const [state, setState] = useState<PagesState>(() => ({ key: contentKey, pages: fallbackPages(narr, holo) }))
  const lastKey = useRef('')
  const minHeight = useRef<{ scope: string; h: number } | null>(null)

  useLayoutEffect(() => {
    const area = areaRef.current
    if (!area || !enabled || (!narr && !holo)) {
      lastKey.current = ''
      setState({ key: contentKey, pages: fallbackPages(narr, holo) })
      return
    }

    const compute = () => {
      const cs = getComputedStyle(area)
      const padX = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight)
      const padY = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom)
      const width = area.clientWidth - padX
      const measuredH = area.clientHeight - padY - SAFETY_PX
      if (width <= 0 || measuredH <= 0) return /* עדיין לא מצויר */

      /* ייצוב גובה: מונע לולאת גובה עם כפתור "המשך" בתחתית */
      const scope = `${contentKey}|${width}|${window.innerWidth}x${window.innerHeight}`
      if (minHeight.current?.scope !== scope || measuredH < minHeight.current.h) minHeight.current = { scope, h: measuredH }
      const maxH = minHeight.current.h

      /* אלמנט מדידה **בתוך הזרימה** הכולל גם את הפסקה וגם את בועת הדיבור האמיתית של ד"ר הולו */
      const wrap = document.createElement('div')
      wrap.setAttribute('aria-hidden', 'true')
      Object.assign(wrap.style, { display: 'block', visibility: 'hidden', pointerEvents: 'none', margin: '0', padding: '0' })

      const pEl = document.createElement('p')
      pEl.className = 'text-lg leading-relaxed'
      Object.assign(pEl.style, { margin: '0', padding: '0', whiteSpace: 'pre-line' })

      const bubbleEl = document.createElement('div')
      bubbleEl.className = 'holo-speech-bubble'
      const headEl = document.createElement('div')
      headEl.className = 'holo-speech-bubble__head'
      headEl.textContent = 'ד״ר הולו'
      const bubbleText = document.createElement('p')
      bubbleText.className = 'text-lg leading-relaxed holo-speech-bubble__text'
      bubbleEl.append(headEl, bubbleText)

      area.appendChild(wrap)

      const fitsCombo = (n: string, h?: string): boolean => {
        wrap.replaceChildren()
        if (n) { pEl.textContent = n; wrap.appendChild(pEl) }
        if (h) { bubbleText.textContent = h; wrap.appendChild(bubbleEl) }
        return wrap.offsetHeight <= maxH
      }

      let result: ScenePage[]
      try {
        if (!narr && holo) {
          result = paginate(holo, (s) => fitsCombo('', s)).map((h) => ({ narrative: '', holo: h }))
        } else {
          const narrPages = paginate(narr, (s) => fitsCombo(s))
          result = narrPages.map((n) => ({ narrative: n }))
          if (holo) {
            const last = result[result.length - 1]
            if (last && fitsCombo(last.narrative, holo)) {
              last.holo = holo
            } else {
              const holoPages = paginate(holo, (s) => fitsCombo('', s))
              for (const hp of holoPages) result.push({ narrative: '', holo: hp })
            }
          }
        }
      } finally {
        wrap.remove()
      }

      const key = `${contentKey}|${width}|${maxH}|${result.map((p) => `${p.narrative}\u0003${p.holo ?? ''}`).join('\u0001')}`
      if (key === lastKey.current) return
      lastKey.current = key
      setState({ key: contentKey, pages: result })
    }

    compute()
    const ro = new ResizeObserver(compute)
    ro.observe(area)
    let cancelled = false
    void document.fonts?.ready.then(() => { if (!cancelled) compute() })
    return () => { cancelled = true; ro.disconnect() }
  }, [contentKey, narr, holo, areaRef, enabled])

  return state.key === contentKey ? state.pages : fallbackPages(narr, holo)
}
