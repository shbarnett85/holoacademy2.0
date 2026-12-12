import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { syncMobileViewport } from './shared/lib/mobileViewport'

/* חישוב viewport דסקטופ מוקטן למובייל אופקי כבר לפני הרינדור הראשון */
syncMobileViewport()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
