import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useI18n } from '../../app/i18n'
import { api, errorMessage } from '../../app/api'
import { Button, EmptyState, Notice, Spinner } from '../../components/ui'
import type { ChatMessage, ChatPage, ChatQuote, ChatSent, ChatThread } from '../../lib/api-types'
import { Composer } from './Composer'
import type { Mode } from './Composer'
import { Message, MessageMenu, Quote } from './Message'
import type { MessageActions } from './Message'
import { localDay, useRefresh, useVisibleArea } from './hooks'
import { IconButton } from './parts'

const REFRESH_MS = 2000
const PAGE = 100
const MOST = 10_000
const GROUP_MS = 5 * 60_000
const NEAR_END_PX = 120

type Loaded = { messages: ChatMessage[]; hasEarlier: boolean }
/** A message shown before the server has it. `id` is set once it does; `failed` offers another try. */
type Pending = { key: string; body: string; quote: ChatQuote | null; id?: number; failed?: boolean }

const quoteOf = (message: ChatMessage): ChatQuote => ({ id: message.id, mine: message.mine, body: message.body })

/** One conversation. Only the messages scroll; the message box stays at the bottom. */
export function Conversation({ thread, onBack }: { thread: ChatThread; onBack: () => void }) {
  const { t, date } = useI18n()
  const base = `/api/chat/threads/${thread.id}`
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [limit, setLimit] = useState(PAGE)
  const [seenId, setSeenId] = useState(0)
  const [typing, setTyping] = useState(false)
  const [pending, setPending] = useState<Pending[]>([])
  const [loadError, setLoadError] = useState('')
  const [actionError, setActionError] = useState('')
  const [note, setNote] = useState('')
  const [mode, setMode] = useState<Mode>(null)
  const [menu, setMenu] = useState<{ message: ChatMessage; bubble: HTMLElement } | null>(null)
  // The first message that was new when the conversation opened: the "New" line goes above it.
  const [firstNew, setFirstNew] = useState<number | null>(null)
  const [below, setBelow] = useState(false)

  const box = useRef<HTMLTextAreaElement>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLOListElement>(null)
  const atEnd = useRef(true)
  const version = useRef({ name: '', limit: 0 })
  const requests = useRef({ started: 0, applied: 0 })
  const readUpTo = useRef<number | null>(null)
  const newestShown = useRef(0)
  const distanceFromEnd = useRef<number | null>(null)
  const jumpAfterLoading = useRef<number | null>(null)
  const sending = useRef(Promise.resolve())
  useVisibleArea()

  const toEnd = () => { if (scroller.current) scroller.current.scrollTop = scroller.current.scrollHeight }

  const markRead = useCallback((id: number) => {
    setBelow(false)
    const before = readUpTo.current ?? 0
    if (id <= before) return
    readUpTo.current = id
    api('POST', `${base}/read`, { messageId: id }).catch(() => { if (readUpTo.current === id) readUpTo.current = before })
  }, [base])

  const load = useCallback(async () => {
    const request = ++requests.current.started
    const known = version.current.limit === limit ? version.current.name : ''
    try {
      const page = await api<ChatPage>('GET', `${base}/messages?limit=${limit}&known=${known}`)
      // A newer answer is already shown, so this one is out of date.
      if (request < requests.current.applied) return
      requests.current.applied = request
      setLoadError('')
      setSeenId(page.seenId)
      setTyping(page.typing)
      if (!page.messages) return
      const { messages, hasEarlier } = page
      version.current = { name: page.version, limit }
      if (readUpTo.current === null) {
        readUpTo.current = page.readId
        setFirstNew(messages.find(message => !message.mine && message.id > page.readId)?.id ?? null)
      }
      const shown = new Set(messages.map(message => message.id))
      setPending(items => items.some(item => item.id && shown.has(item.id)) ? items.filter(item => !item.id || !shown.has(item.id)) : items)
      setLoaded({ messages, hasEarlier })
    } catch (cause) {
      if (request >= requests.current.applied) setLoadError(errorMessage(cause))
    }
  }, [base, limit])
  useRefresh(load, REFRESH_MS)

  const messages = loaded?.messages
  const newest = messages?.at(-1)?.id ?? 0
  const oldest = messages?.[0]?.id ?? 0

  const jumpTo = useCallback((id: number) => {
    const target = scroller.current?.querySelector<HTMLElement>(`[data-message-id="${id}"]`)
    if (!target || !scroller.current) return false
    const offset = target.getBoundingClientRect().top - scroller.current.getBoundingClientRect().top
    scroller.current.scrollTop += offset - scroller.current.clientHeight / 3
    target.removeAttribute('data-flash')
    void target.offsetWidth
    target.setAttribute('data-flash', '')
    return true
  }, [])

  // Earlier messages were added above: the ones on screen stay where they are.
  useLayoutEffect(() => {
    if (distanceFromEnd.current !== null && scroller.current) scroller.current.scrollTop = scroller.current.scrollHeight - distanceFromEnd.current
    distanceFromEnd.current = null
    if (jumpAfterLoading.current !== null) jumpTo(jumpAfterLoading.current)
    jumpAfterLoading.current = null
  }, [oldest, jumpTo])

  // Opens at the first new message, or the end. Later it follows new messages only from the end.
  useLayoutEffect(() => {
    if (!newest) return
    const opening = newestShown.current === 0
    const arrived = messages?.some(message => !message.mine && message.id > newestShown.current)
    newestShown.current = newest
    if (opening) {
      const line = scroller.current?.querySelector<HTMLElement>('[data-new-line]')
      if (line && scroller.current) scroller.current.scrollTop += line.getBoundingClientRect().top - scroller.current.getBoundingClientRect().top - scroller.current.clientHeight / 3
      else toEnd()
      markRead(newest)
      return
    }
    if (atEnd.current) toEnd()
    if (atEnd.current && !document.hidden) markRead(newest)
    else if (arrived) setBelow(true)
  }, [newest, messages, markRead])
  useLayoutEffect(() => { if (atEnd.current) toEnd() }, [pending, typing])

  // The box growing, or the keyboard opening, keeps the newest message in view.
  useEffect(() => {
    if (!scroller.current) return
    const watch = new ResizeObserver(() => { if (atEnd.current) toEnd() })
    watch.observe(scroller.current)
    if (list.current) watch.observe(list.current)
    return () => watch.disconnect()
  }, [])
  // A message that arrived while the page was hidden is read on coming back.
  useEffect(() => {
    const back = () => { if (!document.hidden && atEnd.current && newestShown.current) markRead(newestShown.current) }
    document.addEventListener('visibilitychange', back)
    return () => document.removeEventListener('visibilitychange', back)
  }, [markRead])
  useEffect(() => {
    if (!note) return
    const timer = window.setTimeout(() => setNote(''), 1800)
    return () => window.clearTimeout(timer)
  }, [note])

  function scrolled() {
    const view = scroller.current
    if (!view) return
    atEnd.current = view.scrollTop + view.clientHeight >= view.scrollHeight - NEAR_END_PX
    if (atEnd.current && below) markRead(newest)
  }
  function showEarlier(next: number) {
    if (!scroller.current) return
    distanceFromEnd.current = scroller.current.scrollHeight - scroller.current.scrollTop
    atEnd.current = false
    setLimit(Math.min(MOST, next))
  }

  // One after another, so messages arrive in the order they were written. A retry reuses the
  // same id, so one that did arrive isn't sent twice.
  function deliver(item: Pending) {
    sending.current = sending.current.then(async () => {
      try {
        const sent = await api<ChatSent>('POST', `${base}/messages`, { clientRequestId: item.key, body: item.body, replyToId: item.quote?.id ?? null })
        setPending(items => items.map(other => other.key === item.key ? { ...other, id: sent.id } : other))
        setActionError('')
        await load()
      } catch (cause) {
        setPending(items => items.map(other => other.key === item.key ? { ...other, failed: true } : other))
        setActionError(errorMessage(cause))
      }
    })
  }
  async function act(change: () => Promise<unknown>): Promise<boolean> {
    try {
      await change()
      setActionError('')
      void load()
      return true
    } catch (cause) {
      setActionError(errorMessage(cause))
      return false
    }
  }

  function submit(body: string) {
    if (mode?.kind === 'edit') {
      const { message } = mode
      setMode(null)
      if (body === message.body) return
      void act(() => api('PATCH', `${base}/messages/${message.id}`, { body })).then(saved => {
        // The edit comes back to the box, unless something else was started meanwhile.
        if (!saved) setMode(current => current ?? { kind: 'edit', message: { ...message, body } })
      })
      return
    }
    const item: Pending = { key: crypto.randomUUID(), body, quote: mode ? quoteOf(mode.message) : null }
    setMode(null)
    atEnd.current = true
    setPending(items => [...items, item])
    deliver(item)
  }

  const actions: MessageActions = {
    onMenu: (message, bubble) => setMenu({ message, bubble }),
    onReply: message => {
      setMode({ kind: 'reply', message })
      box.current?.focus()
    },
    onReact: (message, emoji) => {
      const on = !message.reactions.some(reaction => reaction.emoji === emoji && reaction.mine)
      void act(() => api('PUT', `${base}/messages/${message.id}/reactions`, { emoji, on }))
    },
    onJump: id => {
      if (jumpTo(id) || !loaded?.hasEarlier) return
      jumpAfterLoading.current = id
      showEarlier(MOST)
    },
  }

  const today = localDay(new Date())
  // "Seen" shows under your message only while it's the last one they have read.
  const lastSeen = messages?.findLast(message => message.id <= seenId)
  const error = actionError || loadError
  return (
    <section aria-labelledby="chat-title" className="chat-screen z-30 flex flex-col lg:mx-auto lg:max-w-2xl bg-paper">
      <header className="flex shrink-0 items-center gap-2 border-b border-line px-2 pt-[max(8px,env(safe-area-inset-top))] pb-2 lg:px-0">
        <IconButton name="back" label={t('Back')} onClick={onBack} />
        <h1 id="chat-title" className="min-w-0 truncate text-lg font-bold">{thread.name ?? t('Messages')}</h1>
      </header>
      <div ref={scroller} role="log" aria-label={t('Messages')} tabIndex={0} onScroll={scrolled} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-2">
        {!loaded && !loadError && <Spinner />}
        {loaded?.hasEarlier && limit < MOST && <p className="text-center"><Button size="sm" variant="ghost" onClick={() => showEarlier(limit + PAGE)}>{t('Show earlier')}</Button></p>}
        {loaded && !newest && !pending.length && <EmptyState>{t('No messages yet.')}</EmptyState>}
        <ol ref={list}>
          {messages?.map((message, index) => {
            const before = messages[index - 1]
            const sent = new Date(message.createdAt)
            const day = localDay(sent)
            const newDay = !before || localDay(new Date(before.createdAt)) !== day
            const grouped = !newDay && before.mine === message.mine && message.id !== firstNew && !message.replyTo && sent.getTime() - Date.parse(before.createdAt) < GROUP_MS
            return (
              <Fragment key={message.id}>
                {newDay && <li className="mt-3 text-center text-xs font-semibold text-muted">{date(day, today)}</li>}
                {message.id === firstNew && <li data-new-line className="mt-3 flex items-center gap-3 text-xs font-bold text-brand before:h-px before:flex-1 before:bg-brand/40 after:h-px after:flex-1 after:bg-brand/40">{t('New')}</li>}
                <Message message={message} grouped={grouped} seen={message.mine && message.id === lastSeen?.id} actions={actions} />
              </Fragment>
            )
          })}
          {pending.map(item => (
            <li key={item.key} className="mt-3 grid justify-items-end gap-1">
              {item.quote && <div className="max-w-[75%]"><Quote quote={item.quote} /></div>}
              <p className="chat-bubble rounded-2xl rounded-br-md bg-brand-soft px-3 py-2 wrap-anywhere whitespace-pre-wrap text-brand-dark">{item.body}</p>
              {item.failed ? (
                <span className="flex items-center text-sm text-danger">
                  {t('Not sent.')}
                  <Button size="sm" variant="ghost" onClick={() => { setPending(items => items.map(other => other.key === item.key ? { ...other, failed: false } : other)); deliver(item) }}>{t('Try again')}</Button>
                  <Button size="sm" variant="ghost" onClick={() => setPending(items => items.filter(other => other.key !== item.key))}>{t('Discard')}</Button>
                </span>
              ) : <span className="text-xs text-muted">{t('Sending…')}</span>}
            </li>
          ))}
          {typing && (
            <li className="mt-3">
              <span className="sr-only">{t('Typing…')}</span>
              <span aria-hidden="true" className="chat-typing inline-flex gap-1 rounded-2xl rounded-bl-md border border-line bg-card px-4 py-3"><i /><i /><i /></span>
            </li>
          )}
        </ol>
      </div>
      <div className="relative">
        {below && <Button variant="primary" size="sm" className="absolute bottom-2 left-1/2 z-10 -translate-x-1/2 shadow-lg" onClick={() => { atEnd.current = true; toEnd(); markRead(newest) }}>{t('New messages')}</Button>}
        <p role="status" className={note ? 'absolute bottom-2 left-1/2 z-10 -translate-x-1/2 rounded-full bg-ink px-4 py-2 text-sm text-white' : 'sr-only'}>{note}</p>
      </div>
      {error && <Notice kind="error" className="m-2 shrink-0">{t(error)}</Notice>}
      <Composer box={box} mode={mode} onCancel={() => setMode(null)} onSubmit={submit}
        onTyping={() => { api('POST', `${base}/typing`).catch(() => undefined) }} />
      {menu && (
        <MessageMenu message={menu.message} bubble={menu.bubble} onClose={() => setMenu(null)}
          onReact={emoji => actions.onReact(menu.message, emoji)} onReply={() => actions.onReply(menu.message)}
          onCopy={() => { navigator.clipboard.writeText(menu.message.body).then(() => setNote(t('Copied')), () => setActionError('Couldn’t copy the text.')) }}
          onEdit={() => { setMode({ kind: 'edit', message: menu.message }); requestAnimationFrame(() => box.current?.focus()) }}
          onDelete={() => void act(() => api('DELETE', `${base}/messages/${menu.message.id}`))} />
      )}
    </section>
  )
}
