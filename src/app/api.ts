// Same-origin JSON client. Session cookies are HttpOnly; the browser sends them automatically.

export class ApiError extends Error {
  readonly status: number
  readonly code: string
  constructor(status: number, code: string, message: string) {
    super(message)
    this.status = status
    this.code = code
  }
  /** True when the request may not have reached the server, so a retry is safe and useful. */
  get isNetwork() {
    return this.status === 0
  }
}

const TIMEOUT_MS = 15_000
let onSignedOut: (() => void) | null = null
export const setSignedOutHandler = (handler: () => void) => { onSignedOut = handler }

export async function api<T>(method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', url: string, body?: unknown): Promise<T> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS)
  let response: Response
  try {
    response = await fetch(url, {
      method,
      credentials: 'same-origin',
      headers: body === undefined ? { Accept: 'application/json' } : { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
      cache: 'no-store',
    })
  } catch {
    throw new ApiError(0, 'network', navigator.onLine ? 'Couldn’t reach Finance. Check your connection and try again.' : 'You’re offline. Reconnect and try again.')
  } finally {
    clearTimeout(timer)
  }
  const data = await response.json().catch(() => null) as (T & { error?: string; message?: string }) | null
  if (!response.ok) {
    if (response.status === 401 && url !== '/api/auth/login') onSignedOut?.()
    throw new ApiError(response.status, data?.error ?? 'error', data?.message ?? `Request failed (${response.status}).`)
  }
  return data as T
}

export const errorMessage = (error: unknown) => (error instanceof Error ? error.message : 'Something went wrong.')
