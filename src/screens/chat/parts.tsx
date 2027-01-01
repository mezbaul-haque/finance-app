const LINK = /(https?:\/\/[^\s<>"]+)/g

/** Message text with web addresses as links. Everything else stays plain text. */
export function LinkedText({ text }: { text: string }) {
  return text.split(LINK).map((part, index) => {
    if (index % 2 === 0) return part
    // Punctuation at the end belongs to the sentence, not the address.
    const address = part.replace(/[.,;:!?)\]}'’”।]+$/, '')
    return <span key={index}><a href={address} target="_blank" rel="noopener noreferrer" className="underline">{address}</a>{part.slice(address.length)}</span>
  })
}

const ICONS = {
  back: 'M15 18l-6-6 6-6',
  reply: 'M9 14L4 9l5-5M4 9h10a6 6 0 0 1 6 6v5',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
  copy: 'M9 9h11v11H9zM5 15H4V4h11v1',
  edit: 'M4 20h4L19 9l-4-4L4 16zM13 7l4 4',
  trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13',
  smile: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM8.5 14.5a4.5 4.5 0 0 0 7 0M9 9.5h.01M15 9.5h.01',
  send: 'M5 12h14M13 6l6 6-6 6',
  plus: 'M12 5v14M5 12h14',
  close: 'M6 6l12 12M18 6L6 18',
}

export function Icon({ name, size = 20 }: { name: keyof typeof ICONS; size?: number }) {
  return <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth={name === 'more' ? 3 : 2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="shrink-0"><path d={ICONS[name]} /></svg>
}

export function IconButton({ name, label, onClick, className = '' }: { name: keyof typeof ICONS; label: string; onClick: () => void; className?: string }) {
  return <button type="button" aria-label={label} title={label} onClick={onClick} className={`grid size-10 shrink-0 place-items-center rounded-full text-muted hover:bg-brand-soft hover:text-brand-dark ${className}`}><Icon name={name} /></button>
}
