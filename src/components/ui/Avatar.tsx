import { useState } from 'react'
import { cx } from '../../lib/cx'

const sizes = {
  xs: 'h-5 w-5 text-[10px]',
  sm: 'h-7 w-7 text-xs',
  md: 'h-9 w-9 text-sm',
  lg: 'h-24 w-24 text-3xl',
}

/**
 * A round photo, falling back to an initial on the indigo→violet gradient,
 * the one gradient in UI chrome. Falls back on a broken image as well as a
 * missing one, since provider photo URLs expire.
 */
export function Avatar({
  name,
  src,
  size = 'md',
  className,
}: {
  name: string
  src?: string | null
  size?: keyof typeof sizes
  className?: string
}) {
  const [failed, setFailed] = useState(false)
  const base = cx('shrink-0 rounded-full border border-line', sizes[size], className)

  if (src && !failed) {
    return (
      <img
        src={src}
        alt=""
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className={cx(base, 'object-cover')}
      />
    )
  }

  return (
    <span
      aria-hidden="true"
      className={cx(
        base,
        'flex items-center justify-center bg-gradient-to-br from-indigo-500 to-violet-600 font-semibold text-white',
      )}
    >
      {name.trim().charAt(0).toUpperCase() || '?'}
    </span>
  )
}
