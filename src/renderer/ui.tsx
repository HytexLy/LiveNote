import { X } from 'lucide-react'
import {
  useEffect, useLayoutEffect, useRef, useState,
  type ButtonHTMLAttributes, type KeyboardEvent as ReactKeyboardEvent, type ReactNode
} from 'react'
import { createPortal } from 'react-dom'
import { dismissToast, openDialog, set, useStore, type MenuItem } from './store'

export function IconButton({ label, active, className = '', ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string; active?: boolean }) {
  return (
    <button
      type="button" title={label} aria-label={label} aria-pressed={active}
      className={`icon-button ${active ? 'active' : ''} ${className}`} {...props}
    />
  )
}

export function Modal({ title, onClose, size = 'medium', footer, onKeyDown, children }: {
  title: string
  onClose: () => void
  size?: 'small' | 'medium' | 'large'
  footer?: ReactNode
  onKeyDown?: (event: ReactKeyboardEvent) => void
  children: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    dialog.querySelector<HTMLElement>('[data-autofocus]')?.focus()
    set((s) => ({ modals: [...s.modals, dialog] }))
    return () => {
      set((s) => ({ modals: s.modals.filter((m) => m !== dialog) }))
      // Closing it puts the focus back where it was.
      dialog.close()
    }
  }, [])
  return (
    <dialog
      ref={ref} className={`modal ${size}`} aria-label={title}
      onCancel={(e) => {
        if (e.target !== e.currentTarget) return
        e.preventDefault()
        onClose()
      }}
      onKeyDown={(e) => {
        onKeyDown?.(e)
        if (e.key !== 'Escape' || e.defaultPrevented) return
        e.preventDefault()
        onClose()
      }}
    >
      <header>
        <h2>{title}</h2>
        <IconButton label="Close" onClick={onClose}><X size={18} /></IconButton>
      </header>
      <div className="modal-body">{children}</div>
      {footer && <footer>{footer}</footer>}
    </dialog>
  )
}

export const confirmDialog = async (options: { title: string; message: ReactNode; confirm: string; cancel?: string; danger?: boolean }) =>
  (await openDialog<boolean>((close) => (
    <Modal
      title={options.title} size="small" onClose={() => close()}
      footer={
        <>
          <button type="button" data-autofocus onClick={() => close()}>{options.cancel ?? 'Cancel'}</button>
          <button type="button" className={options.danger ? 'danger' : 'primary'} onClick={() => close(true)}>{options.confirm}</button>
        </>
      }
    >
      <p>{options.message}</p>
    </Modal>
  ))) === true

function Prompt({ title, label, value, confirm, close }: PromptOptions & { close: (value?: string) => void }) {
  const [text, setText] = useState(value ?? '')
  return (
    <Modal
      title={title} size="small" onClose={() => close()}
      footer={
        <>
          <button type="button" onClick={() => close()}>Cancel</button>
          <button type="submit" form="prompt" className="primary">{confirm}</button>
        </>
      }
    >
      <form id="prompt" onSubmit={(e) => { e.preventDefault(); close(text.trim()) }}>
        <label className="field">
          {label}
          <input data-autofocus value={text} onChange={(e) => setText(e.target.value)} />
        </label>
      </form>
    </Modal>
  )
}

interface PromptOptions { title: string; label: string; value?: string; confirm: string }
export const promptDialog = (options: PromptOptions) => openDialog<string>((close) => <Prompt {...options} close={close} />)

/** Moves the focus between buttons with the arrow keys. */
function moveFocus(event: ReactKeyboardEvent<HTMLElement>): void {
  const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[event.key]
  if (!step) return
  event.preventDefault()
  const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')]
  const at = buttons.indexOf(document.activeElement as HTMLButtonElement)
  buttons[(at + step + buttons.length) % buttons.length]?.focus()
}

/** A button that opens a small panel below it. */
export function Dropdown({ label, button, className = '', disabled, children }: {
  label: string
  button: ReactNode
  className?: string
  disabled?: boolean
  children: (close: () => void) => ReactNode
}) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const close = () => setOpen(false)

  useLayoutEffect(() => {
    const el = panel.current
    if (!open || !el) return
    // Moves the panel left if it would go off the screen.
    const over = el.getBoundingClientRect().right - window.innerWidth + 8
    if (over > 0) el.style.translate = `${-over}px`
    el.querySelector<HTMLElement>('button:not(:disabled), input')?.focus()
  }, [open])

  useEffect(() => {
    if (!open) return
    const outside = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) close()
    }
    document.addEventListener('pointerdown', outside, true)
    return () => document.removeEventListener('pointerdown', outside, true)
  }, [open])

  return (
    <div
      className={`dropdown ${className}`} ref={root}
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || !open) return
        e.preventDefault()
        e.stopPropagation()
        close()
        trigger.current?.focus()
      }}
      onBlur={(e) => {
        if (e.relatedTarget && !root.current?.contains(e.relatedTarget)) close()
      }}
    >
      <button
        type="button" ref={trigger} className="tool" title={label} aria-label={label}
        aria-haspopup="true" aria-expanded={open} disabled={disabled} onClick={() => setOpen(!open)}
      >
        {button}
      </button>
      {open && <div className="popup" ref={panel} role="group" aria-label={label} onKeyDown={moveFocus}>{children(close)}</div>}
    </div>
  )
}

export function openMenu(event: { currentTarget: Element; clientX: number; clientY: number }, items: MenuItem[]): void {
  const box = event.currentTarget.getBoundingClientRect()
  // The keyboard's menu key doesn't give a useful mouse position.
  const inside = event.clientX > box.left && event.clientX < box.right && event.clientY > box.top && event.clientY < box.bottom
  set({ menu: { x: inside ? event.clientX : box.left + 24, y: inside ? event.clientY : box.bottom, items } })
}

function Menu() {
  const menu = useStore((s) => s.menu)
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const el = ref.current
    if (!menu || !el) return
    const before = document.activeElement as HTMLElement | null
    el.style.left = `${Math.max(8, Math.min(menu.x, window.innerWidth - el.offsetWidth - 8))}px`
    el.style.top = `${Math.max(8, Math.min(menu.y, window.innerHeight - el.offsetHeight - 8))}px`
    el.querySelector<HTMLElement>('button:not(:disabled)')?.focus()
    return () => {
      if (!document.activeElement || document.activeElement === document.body) before?.focus()
    }
  }, [menu])
  if (!menu) return null
  const close = () => set({ menu: null })
  return (
    <div className="menu-backdrop" onPointerDown={close} onContextMenu={(e) => { e.preventDefault(); close() }}>
      <div
        className="popup menu" ref={ref} role="menu" onPointerDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === 'Escape' || e.key === 'Tab') {
            e.preventDefault()
            close()
          } else moveFocus(e)
        }}
      >
        {menu.items.map((item, i) =>
          item === 'line' ? <hr key={i} /> : (
            <button
              key={i} type="button" role="menuitem" disabled={item.disabled} className={item.danger ? 'danger-text' : ''}
              onClick={() => { close(); item.run() }}
            >
              {item.label}
            </button>
          )
        )}
      </div>
    </div>
  )
}

function Toasts() {
  const toasts = useStore((s) => s.toasts)
  // An open dialog covers and blocks everything outside it, so messages go inside.
  const modal = useStore((s) => s.modals.at(-1))
  return createPortal(
    <div className="toasts" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={`toast ${t.error ? 'error' : ''}`} role={t.error ? 'alert' : undefined}>
          <span>{t.message}</span>
          {t.action && (
            <button type="button" className="link" onClick={() => { dismissToast(t.id); t.action!.run() }}>{t.action.label}</button>
          )}
          <IconButton label="Dismiss" onClick={() => dismissToast(t.id)}><X size={16} /></IconButton>
        </div>
      ))}
    </div>,
    modal ?? document.body
  )
}

/** Shows dialogs, menus and messages over the app. */
export function Overlays() {
  const dialogs = useStore((s) => s.dialogs)
  return (
    <>
      {dialogs.map((d) => <div key={d.id} className="contents">{d.content}</div>)}
      <Menu />
      <Toasts />
    </>
  )
}

/** Loads data when something changes, and ignores results that arrive too late. */
export function useLoad<T>(load: () => Promise<T>, deps: unknown[]) {
  const [state, setState] = useState<{ data?: T; error?: string; loading: boolean }>({ loading: true })
  const [count, setCount] = useState(0)
  useEffect(() => {
    let current = true
    setState((s) => ({ ...s, error: undefined, loading: true }))
    load().then(
      (data) => current && setState({ data, loading: false }),
      (error: Error) => current && setState({ error: error.message, loading: false })
    )
    return () => { current = false }
    // The caller lists what "load" depends on.
  }, [...deps, count])
  return { ...state, reload: () => setCount((n) => n + 1) }
}

export const formatDate = (time: number) =>
  new Date(time).toLocaleString('en-AU', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' })

export const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`
