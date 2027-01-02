import { useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react'
import type { FormEvent, KeyboardEvent, RefObject } from 'react'
import { useI18n } from '../../app/i18n'
import { CHAT_EMOJI } from '../../lib/chatEmoji'
import type { ChatMessage } from '../../lib/api-types'
import { dueAgain, hasTouchKeyboard } from './hooks'
import { Icon, IconButton } from './parts'

const MAX_LENGTH = 2000
const TYPING_EVERY_MS = 3000

/** What the box is for besides a new message. */
export type Mode = { kind: 'reply' | 'edit'; message: ChatMessage } | null

/** The message box. Computers: Enter sends and Shift+Enter starts a new line. Phones: Enter starts a new line. */
export function Composer({ box, mode, onCancel, onSubmit, onTyping }: {
  box: RefObject<HTMLTextAreaElement | null>; mode: Mode
  onCancel: () => void; onSubmit: (text: string) => void; onTyping: () => void
}) {
  const { t } = useI18n()
  const area = useRef<HTMLTextAreaElement>(null)
  useImperativeHandle(box, () => area.current!)
  const [text, setText] = useState('')
  // Editing borrows the box: what was being written waits, and comes back afterwards.
  const editing = mode?.kind === 'edit' ? mode.message : null
  const [editingId, setEditingId] = useState<number | null>(null)
  const [waiting, setWaiting] = useState('')
  if (editingId !== (editing?.id ?? null)) {
    setEditingId(editing?.id ?? null)
    if (editing && editingId === null) setWaiting(text)
    setText(editing ? editing.body : waiting)
  }
  const [emojiOpen, setEmojiOpen] = useState(false)
  const lastTyping = useRef(0)

  // On a phone this would open the keyboard over the messages before anyone asked to write.
  useEffect(() => { if (!hasTouchKeyboard()) area.current?.focus() }, [])
  // As tall as its text, up to a limit set in CSS.
  useLayoutEffect(() => {
    const element = area.current
    if (!element) return
    element.style.height = 'auto'
    element.style.height = `${element.scrollHeight + element.offsetHeight - element.clientHeight}px`
  }, [text])

  function change(value: string) {
    setText(value)
    if (value.trim() && !editing && dueAgain(lastTyping, TYPING_EVERY_MS)) onTyping()
  }
  function submit(event?: FormEvent) {
    event?.preventDefault()
    const body = text.trim()
    if (!body) return
    setText('')
    setEmojiOpen(false)
    lastTyping.current = 0
    onSubmit(body)
  }
  function keyed(event: KeyboardEvent) {
    if (event.key === 'Escape' && mode) { event.preventDefault(); onCancel(); return }
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing || hasTouchKeyboard()) return
    event.preventDefault()
    submit()
  }
  function insert(emoji: string) {
    const element = area.current
    const start = element?.selectionStart ?? text.length
    const next = text.slice(0, start) + emoji + text.slice(element?.selectionEnd ?? text.length)
    if (next.length > MAX_LENGTH) return
    change(next)
    requestAnimationFrame(() => {
      if (!hasTouchKeyboard()) element?.focus()
      element?.setSelectionRange(start + emoji.length, start + emoji.length)
    })
  }

  return (
    <form onSubmit={submit} className="shrink-0 border-t border-line bg-paper px-2 pt-2 pb-[max(8px,env(safe-area-inset-bottom))] lg:px-0">
      {mode && (
        <div className="mb-1 flex items-center gap-2 pl-3 text-sm">
          <div className="min-w-0 flex-1 border-l-2 border-brand pl-2">
            <p className="font-semibold text-brand-dark">{editing ? t('Editing your message') : mode.message.mine ? t('Replying to yourself') : t('Replying')}</p>
            <p className="truncate text-muted">{mode.message.body}</p>
          </div>
          <IconButton name="close" label={t('Cancel')} onClick={onCancel} />
        </div>
      )}
      {emojiOpen && (
        <div role="group" aria-label={t('Emoji')} className="mb-2 grid max-h-44 grid-cols-8 overflow-y-auto rounded-2xl border border-line bg-card p-2 sm:grid-cols-12">
          {CHAT_EMOJI.map(emoji => <button key={emoji} type="button" aria-label={emoji} onClick={() => insert(emoji)} className="grid h-10 place-items-center rounded-xl text-xl hover:bg-paper">{emoji}</button>)}
        </div>
      )}
      <div className="flex items-end gap-1">
        <button type="button" aria-label={t('Emoji')} title={t('Emoji')} aria-expanded={emojiOpen} onClick={() => setEmojiOpen(value => !value)} className="grid size-11 shrink-0 place-items-center rounded-full text-muted hover:bg-brand-soft"><Icon name="smile" size={24} /></button>
        <textarea ref={area} rows={1} className="field max-h-40 flex-1 resize-none" aria-label={t('Message')} placeholder={t('Message')} autoComplete="off" maxLength={MAX_LENGTH}
          value={text} onChange={event => change(event.target.value)} onKeyDown={keyed} />
        {/* Pressing it leaves the cursor in the box, so a phone keeps its keyboard open. */}
        <button type="submit" aria-label={editing ? t('Save') : t('Send')} disabled={!text.trim()} onPointerDown={event => event.preventDefault()}
          className="ml-1 grid size-11 shrink-0 place-items-center rounded-full bg-brand text-white hover:bg-brand-dark disabled:bg-brand/50"><Icon name="send" size={22} /></button>
      </div>
    </form>
  )
}
