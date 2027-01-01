import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { PointerEvent } from 'react'
import { useI18n } from '../../app/i18n'
import { CHAT_EMOJI, QUICK_REACTIONS } from '../../lib/chatEmoji'
import type { ChatMessage, ChatQuote } from '../../lib/api-types'
import { Icon, IconButton, LinkedText } from './parts'

const LONG_PRESS_MS = 450
const SWIPE_REPLY_PX = 60

export type MessageActions = {
  onMenu: (message: ChatMessage, bubble: HTMLElement) => void
  onReply: (message: ChatMessage) => void
  onReact: (message: ChatMessage, emoji: string) => void
  onJump: (id: number) => void
}

/** The message a reply answers: a small faded bubble above it. */
export function Quote({ quote, onJump }: { quote: ChatQuote; onJump?: (id: number) => void }) {
  const { t } = useI18n()
  if (quote.body === null) return <p className="rounded-xl border border-line px-3 py-1.5 text-xs text-muted italic">{t('Original message was deleted')}</p>
  const inner = (
    <>
      <span className="flex items-center gap-1 text-xs font-semibold"><Icon name="reply" size={12} />{quote.mine ? t('You') : t('Them')}</span>
      <span className="line-clamp-2 text-xs wrap-anywhere">{quote.body}</span>
    </>
  )
  const style = 'grid max-w-full min-w-0 gap-0.5 rounded-xl border border-line px-3 py-1.5 text-left text-muted'
  return onJump ? <button type="button" onClick={() => onJump(quote.id)} className={`${style} hover:border-brand/50`}>{inner}</button> : <div className={style}>{inner}</div>
}

/** One message. Phones: long-press for its menu, swipe right to reply. Computers: buttons beside it. */
export function Message({ message, grouped, seen, actions }: { message: ChatMessage; grouped: boolean; seen: boolean; actions: MessageActions }) {
  const { t, time, number } = useI18n()
  const { mine } = message
  const bubble = useRef<HTMLDivElement>(null)
  const touch = useRef<{ x: number; y: number; timer: number; swiping: boolean; dx: number } | null>(null)
  useEffect(() => () => window.clearTimeout(touch.current?.timer), [])

  const openMenu = () => { if (bubble.current) actions.onMenu(message, bubble.current) }
  const slide = (dx: number) => { if (bubble.current) bubble.current.style.transform = dx ? `translateX(${dx}px)` : '' }
  function pressed(event: PointerEvent) {
    if (event.pointerType !== 'touch') return
    const timer = window.setTimeout(() => {
      touch.current = null
      navigator.vibrate?.(10)
      openMenu()
    }, LONG_PRESS_MS)
    touch.current = { x: event.clientX, y: event.clientY, timer, swiping: false, dx: 0 }
  }
  function moved(event: PointerEvent) {
    const current = touch.current
    if (!current) return
    const dx = event.clientX - current.x
    const dy = event.clientY - current.y
    if (Math.abs(dx) > 8 || Math.abs(dy) > 8) window.clearTimeout(current.timer)
    if (dx > 12 && dx > Math.abs(dy) * 1.5) current.swiping = true
    if (current.swiping) {
      current.dx = Math.max(0, Math.min(dx, 90))
      slide(current.dx * 0.7)
    }
  }
  function released(event: PointerEvent) {
    const current = touch.current
    touch.current = null
    if (!current) return
    window.clearTimeout(current.timer)
    if (!current.swiping) return
    slide(0)
    // Within this touch, so an iPhone opens its keyboard for the reply.
    if (event.type === 'pointerup' && current.dx >= SWIPE_REPLY_PX) actions.onReply(message)
  }

  return (
    <li data-message-id={message.id} className={`group grid gap-1 ${grouped ? 'mt-1' : 'mt-3'} ${mine ? 'justify-items-end' : 'justify-items-start'}`}>
      <span className="sr-only">{mine ? t('You') : t('Them')}</span>
      {message.replyTo && <div className="max-w-[75%]"><Quote quote={message.replyTo} onJump={actions.onJump} /></div>}
      <div className={`flex max-w-full items-center gap-1 ${mine ? 'flex-row-reverse' : ''}`}>
        <div ref={bubble} onPointerDown={pressed} onPointerMove={moved} onPointerUp={released} onPointerCancel={released}
          onContextMenu={event => { if (window.matchMedia('(hover: none)').matches) event.preventDefault() }}
          className={`chat-bubble min-w-0 rounded-2xl px-3 pt-2 pb-1.5 ${mine ? 'rounded-br-md bg-brand-soft text-brand-dark' : 'rounded-bl-md border border-line bg-card text-ink'}`}>
          <p className="wrap-anywhere whitespace-pre-wrap"><LinkedText text={message.body} /></p>
          <div className="mt-0.5 flex flex-wrap items-center justify-end gap-x-2 gap-y-1">
            {message.reactions.map(reaction => (
              <button key={reaction.emoji} type="button" aria-pressed={reaction.mine} aria-label={t('{emoji} reaction', { emoji: reaction.emoji })} onClick={() => actions.onReact(message, reaction.emoji)}
                className={`mr-auto inline-flex min-h-6 items-center gap-1 rounded-full border px-2 text-sm ${reaction.mine ? 'border-brand bg-card' : 'border-line bg-paper'}`}>
                {reaction.emoji}{reaction.count > 1 && <span className="text-xs">{number(reaction.count)}</span>}
              </button>
            ))}
            <span className="text-xs text-muted">{time(new Date(message.createdAt))}{message.editedAt && ` · ${t('edited')}`}</span>
          </div>
        </div>
        <div className="flex opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 pointer-coarse:opacity-60">
          <IconButton name="reply" label={t('Reply')} onClick={() => actions.onReply(message)} className="size-8 pointer-coarse:hidden" />
          <IconButton name="more" label={t('Message options')} onClick={openMenu} className="size-8" />
        </div>
      </div>
      {seen && <span className="text-xs text-muted">{t('Seen')}</span>}
    </li>
  )
}

/** A message's menu, opened beside its bubble and kept on screen. Escape or a tap outside closes it. */
export function MessageMenu({ message, bubble, onClose, onReact, onReply, onCopy, onEdit, onDelete }: {
  message: ChatMessage; bubble: HTMLElement; onClose: () => void
  onReact: (emoji: string) => void; onReply: () => void; onCopy: () => void; onEdit: () => void; onDelete: () => void
}) {
  const { t } = useI18n()
  const ref = useRef<HTMLDialogElement>(null)
  const [allEmoji, setAllEmoji] = useState(false)
  const [deleting, setDeleting] = useState(false)
  useLayoutEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    if (!dialog.open) dialog.showModal()
    const beside = bubble.getBoundingClientRect()
    const { width, height } = dialog.getBoundingClientRect()
    const fit = (value: number, size: number, room: number) => Math.max(8, Math.min(value, room - size - 8))
    const below = beside.bottom + 6
    const top = below + height + 8 <= window.innerHeight ? below : beside.top - height - 6
    dialog.style.left = `${fit(message.mine ? beside.right - width : beside.left, width, window.innerWidth)}px`
    dialog.style.top = `${fit(top, height, window.innerHeight)}px`
  }, [bubble, message.mine, allEmoji, deleting])
  // Closed first: closing gives the focus back, and a reply or an edit then moves it to the message box.
  const choose = (action: () => void) => () => { ref.current?.close(); action() }
  const mine = new Set(message.reactions.filter(reaction => reaction.mine).map(reaction => reaction.emoji))
  const item = 'flex min-h-11 w-full items-center gap-3 rounded-xl px-3 text-left font-semibold hover:bg-paper'
  return (
    <dialog ref={ref} aria-label={t('Message options')} onClose={onClose} onClick={event => { if (event.target === event.currentTarget) ref.current?.close() }}
      className="chat-menu fixed m-0">
      <div className="p-2">
        <div role="group" aria-label={t('Reactions')} className={`grid grid-cols-7 ${allEmoji ? 'max-h-56 overflow-y-auto' : ''}`}>
          {(allEmoji ? CHAT_EMOJI : QUICK_REACTIONS).map(emoji => (
            <button key={emoji} type="button" aria-pressed={mine.has(emoji)} aria-label={t('React with {emoji}', { emoji })} onClick={choose(() => onReact(emoji))}
              className={`grid h-10 place-items-center rounded-xl text-xl hover:bg-paper ${mine.has(emoji) ? 'bg-brand-soft' : ''}`}>{emoji}</button>
          ))}
          {!allEmoji && <button type="button" aria-label={t('More reactions')} onClick={() => setAllEmoji(true)} className="grid h-10 place-items-center rounded-xl text-muted hover:bg-paper"><Icon name="plus" /></button>}
        </div>
        {!allEmoji && (
          <div className="mt-1 border-t border-line pt-1">
            <button type="button" className={item} onClick={choose(onReply)}><Icon name="reply" />{t('Reply')}</button>
            <button type="button" className={item} onClick={choose(onCopy)}><Icon name="copy" />{t('Copy text')}</button>
            {message.mine && <button type="button" className={item} onClick={choose(onEdit)}><Icon name="edit" />{t('Edit')}</button>}
            {message.mine && (deleting
              ? <button key="sure" type="button" className={`${item} bg-danger-soft text-danger`} onClick={choose(onDelete)}><Icon name="trash" />{t('Delete for both')}</button>
              : <button key="ask" type="button" className={`${item} text-danger`} onClick={() => setDeleting(true)}><Icon name="trash" />{t('Delete')}</button>)}
          </div>
        )}
      </div>
    </dialog>
  )
}
