import { useEffect } from 'react'

/** Runs `load` now, then again `ms` after each run finishes. Waits while the page is hidden. */
export function useRefresh(load: () => Promise<void>, ms: number) {
  useEffect(() => {
    let stopped = false
    let running = false
    let timer: number | undefined
    const tick = async () => {
      if (running || document.hidden) return
      running = true
      window.clearTimeout(timer)
      await load()
      running = false
      if (!stopped) timer = window.setTimeout(() => void tick(), ms)
    }
    const onVisible = () => { void tick() }
    document.addEventListener('visibilitychange', onVisible)
    void tick()
    return () => {
      stopped = true
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [load, ms])
}

/**
 * Phones: the chat covers exactly the part of the screen the keyboard leaves visible. iPhones
 * slide the page up instead of making it smaller, and report the final size only as the keyboard
 * stops moving, so it's measured again shortly after the focus changes. Not while zoomed in.
 */
export function useVisibleArea() {
  useEffect(() => {
    const view = window.visualViewport
    if (!view) return
    const root = document.documentElement
    const clear = () => { root.style.removeProperty('--chat-height'); root.style.removeProperty('--chat-top') }
    const fit = () => {
      if (Math.abs(view.scale - 1) > 0.01) { clear(); return }
      root.style.setProperty('--chat-height', `${Math.round(view.height)}px`)
      root.style.setProperty('--chat-top', `${Math.max(0, Math.round(view.offsetTop))}px`)
    }
    let timers: number[] = []
    const settle = () => {
      timers.forEach(window.clearTimeout)
      timers = [0, 60, 180, 350, 600].map(ms => window.setTimeout(fit, ms))
    }
    fit()
    view.addEventListener('resize', fit)
    view.addEventListener('scroll', fit)
    document.addEventListener('focusin', settle)
    document.addEventListener('focusout', settle)
    return () => {
      view.removeEventListener('resize', fit)
      view.removeEventListener('scroll', fit)
      document.removeEventListener('focusin', settle)
      document.removeEventListener('focusout', settle)
      timers.forEach(window.clearTimeout)
      clear()
    }
  }, [])
}

export const hasTouchKeyboard = () => window.matchMedia('(pointer: coarse)').matches

/** The day a message was sent, on this device, as YYYY-MM-DD. */
export function localDay(value: Date): string {
  return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}`
}

/** At most one true every `ms`; `last` remembers when that was. */
export function dueAgain(last: { current: number }, ms: number): boolean {
  const now = Date.now()
  if (now - last.current < ms) return false
  last.current = now
  return true
}
