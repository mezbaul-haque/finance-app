import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { useI18n } from '../app/i18n'
import { api, ApiError, errorMessage } from '../app/api'
import { Button, EmptyState, Notice, PageTitle, Spinner } from '../components/ui'
import NotFound from '../components/NotFound'
import type { ChatMessage, ChatPage, ChatThread, ChatThreads } from '../lib/api-types'

const REFRESH_MS = 5000
const PAGE = 100

/** Runs `load` now, then again 5 seconds after each run finishes. Waits while the page is hidden. */
function useRefresh(load: () => Promise<void>) {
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
      if (!stopped) timer = window.setTimeout(() => void tick(), REFRESH_MS)
    }
    const onVisible = () => { void tick() }
    document.addEventListener('visibilitychange', onVisible)
    void tick()
    return () => {
      stopped = true
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [load])
}

/**
 * Messages between a managed copy's members and the managing copy's owner. Nothing in
 * the app links here: ten taps on the logo open it, at no address of its own (see Brand in App.tsx). An account
 * without chat sees the ordinary "Page not found".
 */
export default function Chat() {
  const { t, dateTime } = useI18n()
  const [list, setList] = useState<ChatThreads | null>(null)
  const [missing, setMissing] = useState(false)
  const [error, setError] = useState('')
  const [open, setOpen] = useState<ChatThread | null>(null)

  const load = useCallback(async () => {
    try {
      setList(await api<ChatThreads>('GET', '/api/chat/threads'))
      setError('')
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 404) setMissing(true)
      else setError(errorMessage(cause))
    }
  }, [])
  const current = open ?? (list?.side === 'member' ? list.threads[0] : null)
  // The list needs no refreshing while a conversation is open or there is no chat here.
  const idle = useCallback(async () => {}, [])
  useRefresh(current || missing ? idle : load)

  if (missing) return <NotFound />
  if (current) return <Conversation key={current.id} thread={current} onBack={open ? () => setOpen(null) : undefined} />
  return (
    <div className="mx-auto max-w-2xl">
      <PageTitle title={t('Messages')} />
      {error && <Notice kind="error" className="mb-3">{t(error)}</Notice>}
      {!list && !error && <Spinner />}
      {list?.threads.length === 0 && <EmptyState>{t('No one to message yet.')}</EmptyState>}
      <ul className="grid gap-2">
        {list?.threads.map(thread => (
          <li key={thread.id}>
            <button type="button" onClick={() => setOpen(thread)} className="grid w-full gap-0.5 rounded-2xl border border-line bg-card p-4 text-left hover:border-brand/50">
              <span className="truncate font-semibold">{thread.name}</span>
              {thread.lastMessage && (
                <>
                  <span className="truncate text-sm text-muted">{thread.lastMessage.mine ? t('You: {text}', { text: thread.lastMessage.body }) : thread.lastMessage.body}</span>
                  <span className="text-xs text-muted">{dateTime(new Date(thread.lastMessage.createdAt))}</span>
                </>
              )}
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}

function Conversation({ thread, onBack }: { thread: ChatThread; onBack?: () => void }) {
  const { t } = useI18n()
  const url = `/api/chat/threads/${thread.id}/messages`
  const [limit, setLimit] = useState(PAGE)
  const [page, setPage] = useState<ChatPage | null>(null)
  const [loadError, setLoadError] = useState('')
  const [actionError, setActionError] = useState('')
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  // A retry of the same text reuses its id, so a message that did arrive isn't sent twice.
  const draft = useRef<{ id: string; body: string } | null>(null)
  // Counts sends and deletes: a refresh that started before one would bring back old messages.
  const changes = useRef(0)
  const scroller = useRef<HTMLDivElement>(null)
  const atBottom = useRef(true)

  const load = useCallback(async () => {
    const before = changes.current
    try {
      const next = await api<ChatPage>('GET', `${url}?limit=${limit}`)
      if (before === changes.current) setPage(next)
      setLoadError('')
    } catch (cause) {
      setLoadError(errorMessage(cause))
    }
  }, [url, limit])
  useRefresh(load)

  useLayoutEffect(() => {
    if (atBottom.current && scroller.current) scroller.current.scrollTop = scroller.current.scrollHeight
  }, [page])

  async function send(event: FormEvent) {
    event.preventDefault()
    const body = text.trim()
    if (!body || busy) return
    if (draft.current?.body !== body) draft.current = { id: crypto.randomUUID(), body }
    setBusy(true)
    setActionError('')
    try {
      const sent = await api<ChatMessage>('POST', url, { clientRequestId: draft.current.id, body })
      changes.current++
      draft.current = null
      atBottom.current = true
      setText('')
      setPage(value => ({ hasEarlier: value?.hasEarlier ?? false, messages: [...(value?.messages ?? []).filter(message => message.id !== sent.id), sent] }))
    } catch (cause) {
      setActionError(errorMessage(cause))
    } finally {
      setBusy(false)
    }
  }

  async function remove(id: number) {
    setActionError('')
    try {
      await api('DELETE', `${url}/${id}`)
      changes.current++
      setPage(value => value && { ...value, messages: value.messages.filter(message => message.id !== id) })
    } catch (cause) {
      setActionError(errorMessage(cause))
    }
  }

  const error = actionError || loadError
  return (
    <div className="mx-auto max-w-2xl">
      <PageTitle title={thread.name ?? t('Messages')} action={onBack && <Button size="sm" onClick={onBack}>{t('Back')}</Button>} />
      <div ref={scroller} role="log" aria-label={t('Messages')} tabIndex={0}
        onScroll={event => { const box = event.currentTarget; atBottom.current = box.scrollHeight - box.scrollTop - box.clientHeight < 40 }}
        className="h-[50svh] overflow-y-auto rounded-2xl border border-line bg-card p-3 sm:p-4">
        {!page && !loadError && <Spinner />}
        {page?.hasEarlier && <p className="mb-3 text-center"><Button size="sm" variant="ghost" onClick={() => { atBottom.current = false; setLimit(value => value + PAGE) }}>{t('Show earlier')}</Button></p>}
        {page?.messages.length === 0 && <EmptyState>{t('No messages yet.')}</EmptyState>}
        <ul className="grid gap-3">
          {page?.messages.map(message => <Message key={message.id} message={message} onDelete={() => remove(message.id)} />)}
        </ul>
      </div>
      {error && <Notice kind="error" className="mt-3">{t(error)}</Notice>}
      <form onSubmit={send} className="mt-3 flex gap-2">
        <input className="field flex-1" aria-label={t('Message')} placeholder={t('Message')} autoComplete="off" maxLength={2000} value={text} onChange={event => setText(event.target.value)} />
        <Button type="submit" variant="primary" disabled={busy || !text.trim()}>{busy ? t('Sending…') : t('Send')}</Button>
      </form>
    </div>
  )
}

function Message({ message, onDelete }: { message: ChatMessage; onDelete: () => Promise<void> }) {
  const { t, dateTime } = useI18n()
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  async function remove() {
    setBusy(true)
    await onDelete()
    setBusy(false)
  }
  return (
    <li className={`grid gap-0.5 ${message.mine ? 'justify-items-end' : 'justify-items-start'}`}>
      <span className="sr-only">{message.mine ? t('You') : t('Them')}</span>
      <p className={`max-w-[85%] rounded-2xl px-3 py-2 wrap-anywhere whitespace-pre-wrap ${message.mine ? 'bg-brand-soft text-brand-dark' : 'border border-line bg-paper text-ink'}`}>{message.body}</p>
      <div className="flex flex-wrap items-center gap-x-1 text-xs text-muted">
        <time dateTime={message.createdAt}>{dateTime(new Date(message.createdAt))}</time>
        {message.mine && !confirming && <Button size="sm" variant="ghost" onClick={() => setConfirming(true)}>{t('Delete')}</Button>}
        {confirming && (
          <>
            <Button size="sm" variant="danger" disabled={busy} onClick={() => void remove()}>{t('Delete for both')}</Button>
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => setConfirming(false)}>{t('Cancel')}</Button>
          </>
        )}
      </div>
    </li>
  )
}
