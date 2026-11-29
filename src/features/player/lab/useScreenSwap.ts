import { useNavigate } from 'react-router-dom'
import { useGameFeel } from '../gameFeel/engine'
import { swapScreens, type SwapDir } from './screenSwap'

/* מעבר תזוזה אל מסך אחר באותו חדר (screenSwap): עמוד הפתיחה, הבית של התלמיד, מסך הפתיחה של שיעור.
   swap(to, { dir, run }): run הוא מה שקורה ברגע ההחלפה (ברירת המחדל: ניווט אל to); ביציאה מחשבון הוא גם מנקה את החשבון.
   מחזיר false כשאין מעבר (יעד אחר, דפדפן בלי View Transitions, תנועה מופחתת, עוצמה עדינה): אז שום דבר לא קרה,
   והקורא מנווט בעצמו, בדרך שהייתה לו קודם */
export function useScreenSwap(): (to: string, opts?: { dir?: SwapDir; run?: () => void }) => boolean {
  const navigate = useNavigate()
  const feel = useGameFeel()
  const moving = !feel.reduced && feel.level !== 'gentle'
  return (to, opts) => moving && swapScreens(opts?.run ?? (() => navigate(to)), to, opts?.dir ?? 'in')
}
