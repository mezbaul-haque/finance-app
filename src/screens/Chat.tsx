import { useCallback, useState } from 'react'
import { useI18n } from '../app/i18n'
import { api, ApiError, errorMessage } from '../app/api'
import { closeChat } from '../app/router'
import { EmptyState, Notice, PageTitle, Spinner } from '../components/ui'
import NotFound from '../components/NotFound'
import type { ChatThread, ChatThreads } from '../lib/api-types'
import { Conversation } from './chat/Conversation'
import { useRefresh } from './chat/hooks'

const REFRESH_MS = 5000

/**
 * Messages between a managed copy's members and the managing copy's owner. Nothing in
 * the app links here: ten taps on the logo open it, at no address of its own (see Brand
 * in App.tsx). An account without chat sees the ordinary "Page not found".
 */
export default function Chat() {
  const { t, dateTime, number } = useI18n()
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
  useRefresh(current || missing ? idle : load, REFRESH_MS)

  if (missing) return <NotFound />
  // A member has only one conversation, so going back leaves chat.
  if (current) return <Conversation key={current.id} thread={current} onBack={open ? () => setOpen(null) : closeChat} />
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
              <span className="flex items-center justify-between gap-2">
                <span className="truncate font-semibold">{thread.name}</span>
                {thread.unread > 0 && <span className="shrink-0 rounded-full bg-brand px-2 text-xs leading-5 font-bold text-white">{number(thread.unread)}<span className="sr-only"> {t('New')}</span></span>}
              </span>
              {thread.lastMessage && (
                <>
                  <span className={`truncate text-sm ${thread.unread ? 'font-semibold text-ink' : 'text-muted'}`}>{thread.lastMessage.mine ? t('You: {text}', { text: thread.lastMessage.body }) : thread.lastMessage.body}</span>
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
