import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { syncMobileViewport } from './shared/lib/mobileViewport'
import { prefetchShowcaseIfHome } from './features/home/showcaseCache'

/* חישוב viewport דסקטופ מוקטן למובייל אופקי כבר לפני הרינדור הראשון */
syncMobileViewport()
/* טעינה מוקדמת של שיעורי הפורטל והתמונה הראשונה במקביל לטעינת ה-bundle של דף הבית */
prefetchShowcaseIfHome()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
