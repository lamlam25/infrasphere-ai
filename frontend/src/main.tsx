import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'

/**
 * Recover from a static host that answered a deep link with its 404 page.
 *
 * Render's static runtime serves `404.html` for any path it cannot match,
 * and the response status is 404 even though the body is the real app. The
 * app still boots from that body, but the browser reports the navigation as
 * failed and a refresh keeps failing.
 *
 * The built 404.html records the requested path in sessionStorage. When that
 * marker is present we know the document came from the fallback, and we can
 * make the browser treat the route as a normal page load.
 *
 * The recovery must not re-request the same URL: on a host without a rewrite
 * rule that request returns the same 404 document again, and the marker
 * would be written afresh, looping forever. So instead of reloading we
 * rewrite the history entry for the current path, which turns the failed
 * navigation into a same-document navigation that the router handles
 * normally.
 */
function recoverFromSpaFallback(): void {
  let fallbackPath: string | null = null
  try {
    fallbackPath = sessionStorage.getItem('infrasphere_spa_fallback')
  } catch {
    // Private mode or blocked storage: nothing to recover from.
    return
  }

  if (!fallbackPath) return

  try {
    sessionStorage.removeItem('infrasphere_spa_fallback')
  } catch {
    // Ignore: the history rewrite below is the actual fix.
  }

  // Only act on the path the fallback recorded, and only once.
  if (window.location.pathname !== fallbackPath) return

  // Replace the current history entry so a reload of this URL starts from a
  // clean state, and mark the document as recovered so the router treats it
  // as a regular route instead of a failed navigation.
  window.history.replaceState(
    { ...window.history.state, infrasphereRecovered: true },
    '',
    fallbackPath
  )
}

recoverFromSpaFallback()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
