const KEY = 'finance-reloaded-at'

/** Reloads the page to pick up a new version, but not again within a minute, so it can't loop. */
export function reloadOnce() {
  try {
    if (!navigator.onLine || Date.now() - Number(sessionStorage.getItem(KEY) ?? 0) < 60_000) return
    sessionStorage.setItem(KEY, String(Date.now()))
  } catch {
    return // Without storage there's no way to stop a loop; the error screen has a button.
  }
  window.location.reload()
}
