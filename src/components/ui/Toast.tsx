import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { AlertTriangle, Check, X } from 'lucide-react'
import { cx } from '../../lib/cx'

type Tone = 'neutral' | 'success' | 'danger'

interface Toast {
  id: number
  tone: Tone
  message: ReactNode
}

interface ToastApi {
  show: (message: ReactNode, tone?: Tone) => void
  error: (message: ReactNode) => void
  success: (message: ReactNode) => void
}

const ToastContext = createContext<ToastApi | null>(null)

/** `const toast = useToast(); toast.error('…')` needs a `<ToastProvider>` above. */
export function useToast(): ToastApi {
  const ctx = useContext(ToastContext)
  if (!ctx) throw new Error('useToast must be used inside <ToastProvider>')
  return ctx
}

/**
 * Short-lived messages, bottom-right. Errors stay until dismissed; they're
 * usually the only record of why something didn't happen. Others go after 4s.
 */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([])
  const nextId = useRef(1)

  const dismiss = useCallback((id: number) => setToasts((t) => t.filter((x) => x.id !== id)), [])

  const show = useCallback((message: ReactNode, tone: Tone = 'neutral') => {
    const id = nextId.current++
    // Keep the stack short: the oldest goes once there are five.
    setToasts((t) => [...t.slice(-4), { id, tone, message }])
  }, [])

  const api = useRef<ToastApi>({
    show: (m, t) => show(m, t),
    error: (m) => show(m, 'danger'),
    success: (m) => show(m, 'success'),
  }).current

  return (
    <ToastContext.Provider value={api}>
      {children}
      {createPortal(
        <div
          role="region"
          aria-label="Notifications"
          className="pointer-events-none fixed right-4 bottom-4 z-80 flex w-80 flex-col gap-2"
        >
          {toasts.map((t) => (
            <ToastItem key={t.id} toast={t} onDismiss={() => dismiss(t.id)} />
          ))}
        </div>,
        document.body,
      )}
    </ToastContext.Provider>
  )
}

function ToastItem({ toast, onDismiss }: { toast: Toast; onDismiss: () => void }) {
  useEffect(() => {
    if (toast.tone === 'danger') return
    const t = setTimeout(onDismiss, 4000)
    return () => clearTimeout(t)
  }, [toast.tone, onDismiss])

  const Icon = toast.tone === 'danger' ? AlertTriangle : toast.tone === 'success' ? Check : null
  return (
    <div
      role={toast.tone === 'danger' ? 'alert' : 'status'}
      className={cx(
        'pop-in pointer-events-auto flex items-start gap-2.5 border bg-canvas px-3 py-2.5 text-sm shadow-lg shadow-black/40',
        toast.tone === 'danger' ? 'border-danger-line' : 'border-line-strong',
      )}
    >
      {Icon && (
        <Icon
          size={15}
          strokeWidth={1.75}
          aria-hidden="true"
          className={cx('mt-0.5 shrink-0', toast.tone === 'danger' ? 'text-danger' : 'text-accent')}
        />
      )}
      <div className="min-w-0 flex-1 text-fg-secondary">{toast.message}</div>
      <button
        type="button"
        onClick={onDismiss}
        aria-label="Dismiss"
        className="-mr-1 flex h-5 w-5 shrink-0 items-center justify-center text-fg-faint transition hover:text-fg"
      >
        <X size={13} strokeWidth={1.75} aria-hidden="true" />
      </button>
    </div>
  )
}
