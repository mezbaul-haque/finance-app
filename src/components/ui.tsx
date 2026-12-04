import { useI18n } from '../app/i18n'
import { useEffect, useId, useRef } from 'react'
import type { ButtonHTMLAttributes, ReactNode } from 'react'

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'secondary' | 'ghost' | 'danger'; size?: 'md' | 'lg' | 'sm' }

export function Button({ variant = 'secondary', size = 'md', className = '', type = 'button', ...props }: ButtonProps) {
  const variants = {
    primary: 'bg-brand text-white hover:bg-brand-dark disabled:bg-brand/50',
    secondary: 'bg-card text-ink border border-line hover:border-brand/50',
    ghost: 'text-brand hover:bg-brand-soft',
    danger: 'bg-card text-danger border border-danger/30 hover:bg-danger-soft',
  }
  const sizes = { sm: 'min-h-9 px-3 text-sm', md: 'min-h-11 px-4', lg: 'min-h-14 px-5 text-lg' }
  return <button type={type} className={`inline-flex items-center justify-center gap-2 rounded-xl font-semibold transition-colors disabled:cursor-not-allowed ${variants[variant]} ${sizes[size]} ${className}`} {...props} />
}

export function Card({ children, className = '', as: Tag = 'section', ...rest }: { children: ReactNode; className?: string; as?: 'section' | 'div' | 'article'; 'aria-labelledby'?: string; 'aria-label'?: string }) {
  return <Tag className={`min-w-0 rounded-2xl border border-line bg-card p-4 sm:p-5 ${className}`} {...rest}>{children}</Tag>
}

export function Money({ poisha, signed, whole, className = '' }: { poisha: number; signed?: boolean; whole?: boolean; className?: string }) {
  const { money: formatBDT } = useI18n()
  return <span className={`tabular whitespace-nowrap ${className}`}>{formatBDT(poisha, { signed, whole })}</span>
}

export function Field({ label, hint, children, className = '' }: { label: string; hint?: string; children: (id: string, describedBy?: string) => ReactNode; className?: string }) {
  const id = useId()
  const hintId = hint ? `${id}-hint` : undefined
  return (
    <div className={`grid gap-1.5 ${className}`}>
      <label htmlFor={id} className="text-sm font-semibold text-ink">{label}</label>
      {children(id, hintId)}
      {hint && <p id={hintId} className="text-xs text-muted">{hint}</p>}
    </div>
  )
}

export function Notice({ kind = 'info', children, className = '' }: { kind?: 'info' | 'error' | 'success' | 'warn'; children: ReactNode; className?: string }) {
  const styles = { info: 'bg-brand-soft text-brand-dark', error: 'bg-danger-soft text-danger', success: 'bg-brand-soft text-good', warn: 'bg-warn-soft text-warn' }
  return <div role={kind === 'error' ? 'alert' : 'status'} className={`rounded-xl px-3 py-2.5 text-sm ${styles[kind]} ${className}`}>{children}</div>
}

export function PageTitle({ title, eyebrow, action }: { title: string; eyebrow?: string; action?: ReactNode }) {
  return (
    <div className="mb-4 flex items-end justify-between gap-3">
      <div>
        {eyebrow && <p className="mb-1 text-xs font-bold tracking-[.12em] text-muted uppercase">{eyebrow}</p>}
        <h1 className="font-serif text-3xl leading-tight tracking-tight">{title}</h1>
      </div>
      {action}
    </div>
  )
}

/** A native <dialog> opened as a modal; Escape and the close button both close it. */
export function Modal({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: string; children: ReactNode }) {
  const { t } = useI18n()
  const ref = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  useEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    if (open && !dialog.open) dialog.showModal()
    if (!open && dialog.open) dialog.close()
  }, [open])
  return (
    <dialog ref={ref} aria-labelledby={titleId} onClose={onClose} onCancel={event => { event.preventDefault(); onClose() }}>
      {open && (
        <div className="p-5">
          <div className="mb-4 flex items-center justify-between gap-3">
            <h2 id={titleId} className="text-lg font-bold">{title}</h2>
            <button type="button" onClick={onClose} className="grid size-10 place-items-center rounded-full text-2xl leading-none text-muted hover:bg-paper" aria-label={t('Close')}>×</button>
          </div>
          {children}
        </div>
      )}
    </dialog>
  )
}

export function Spinner({ label = 'Loading…' }: { label?: string }) {
  const { t } = useI18n()
  return <p role="status" className="py-10 text-center text-muted">{t(label)}</p>
}

export function EmptyState({ children }: { children: ReactNode }) {
  return <p className="rounded-xl border border-dashed border-line px-4 py-6 text-center text-sm text-muted">{children}</p>
}

export function Toggle({ checked, onChange, label, description, disabled }: { checked: boolean; onChange: (value: boolean) => void; label: string; description?: string; disabled?: boolean }) {
  const id = useId()
  return (
    <div className="flex items-start justify-between gap-4 py-2">
      <label htmlFor={id} className="grid gap-0.5">
        <span className="font-semibold">{label}</span>
        {description && <span className="text-sm text-muted">{description}</span>}
      </label>
      <input id={id} type="checkbox" role="switch" checked={checked} disabled={disabled} onChange={event => onChange(event.target.checked)}
        className="mt-1 h-6 w-11 shrink-0 cursor-pointer appearance-none rounded-full bg-line transition-colors before:block before:size-5 before:translate-x-0.5 before:translate-y-0.5 before:rounded-full before:bg-white before:shadow before:transition-transform checked:bg-brand checked:before:translate-x-5.5 disabled:opacity-50" />
    </div>
  )
}
