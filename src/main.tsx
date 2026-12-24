import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import './app/pwa'
import App from './App.tsx'
import { reloadOnce } from './app/reload'

// After an update, a page opened before it asks for screen files that no longer exist.
// Reloading picks up the new version.
window.addEventListener('vite:preloadError', () => reloadOnce())

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(error => console.warn('Service worker registration failed', error))
  })
}
