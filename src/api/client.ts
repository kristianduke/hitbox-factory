import type { ErrorPayload } from '../bindings'

/**
 * A command failure, thrown. tauri-specta returns `{ status, data | error }`;
 * TanStack Query wants a promise that rejects, so `unwrap` bridges the two.
 */
export class ApiError extends Error {
  readonly kind: ErrorPayload['kind']

  constructor(payload: ErrorPayload) {
    super(payload.message)
    this.name = 'ApiError'
    this.kind = payload.kind
  }
}

type Result<T> = { status: 'ok'; data: T } | { status: 'error'; error: ErrorPayload }

export async function unwrap<T>(call: Promise<Result<T>>): Promise<T> {
  const result = await call
  if (result.status === 'error') throw new ApiError(result.error)
  return result.data
}

/** A message for any thrown thing, for toasts and inline errors. */
export function errorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : typeof error === 'string' ? error : ''
  return message.trim() || 'Something went wrong.'
}
