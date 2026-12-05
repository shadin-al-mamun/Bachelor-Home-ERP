import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { registerSW } from 'virtual:pwa-register'
import './index.css'
import './styles/print.css'
import './i18n'
import App from './App.tsx'

// Safe Service Worker registration for PWA with automatic activation and single reload
const updateSW = registerSW({
  immediate: true,
  onNeedRefresh() {
    updateSW(true)
  },
  onOfflineReady() {
    // App cached and ready for offline use
  },
})

if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
  let hadController = Boolean(navigator.serviceWorker.controller)
  let reloadingForUpdate = false

  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (hadController && !reloadingForUpdate) {
      reloadingForUpdate = true
      window.location.reload()
    }
    hadController = true
  })

  const checkForSWUpdate = () => {
    navigator.serviceWorker.ready
      .then((reg) => reg.update())
      .catch(() => {})
  }

  checkForSWUpdate()
  window.addEventListener('focus', checkForSWUpdate)
  window.addEventListener('online', checkForSWUpdate)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      checkForSWUpdate()
    }
  })
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
