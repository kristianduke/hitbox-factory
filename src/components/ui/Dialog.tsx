import type { ReactNode } from 'react'
import { Overlay } from './Overlay'

/**
 * A small modal for a question with an answer: confirm, rename, discard.
 * An `Overlay` at its smallest; for showing content, use `Overlay` directly.
 */
export function Dialog({
  open,
  onClose,
  title,
  description,
  footer,
  children,
}: {
  open: boolean
  onClose: () => void
  title: ReactNode
  description?: ReactNode
  /** Action row, right-aligned. Put the primary action last. */
  footer?: ReactNode
  children?: ReactNode
}) {
  return (
    <Overlay
      open={open}
      onClose={onClose}
      title={title}
      description={description}
      footer={footer}
      size="sm"
    >
      {children}
    </Overlay>
  )
}
