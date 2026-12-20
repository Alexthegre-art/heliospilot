import { createRoot } from 'react-dom/client'
import { registerSW } from 'virtual:pwa-register'
import '@fontsource-variable/inter'
import App from './app/App'
import './design-system/app.css'

createRoot(document.getElementById('root')!).render(<App />)
if (import.meta.env.PROD) {
  registerSW({
    immediate: true,
    onRegisteredSW: (_url, registration) => {
      if (!registration) return
      const intervalMs = 60_000
      let nextCheckAt = 0
      const checkForUpdate = () => {
        const now = Date.now()
        if (document.visibilityState !== 'visible' || !navigator.onLine || !registration.active
          || registration.installing || now < nextCheckAt) return
        nextCheckAt = now + intervalMs
        void registration.update().catch(() => undefined)
      }
      document.addEventListener('visibilitychange', checkForUpdate)
      window.addEventListener('focus', checkForUpdate)
      window.addEventListener('online', checkForUpdate)
      window.setInterval(checkForUpdate, intervalMs)
    },
  })
}
