import { SQUARE_VERSION, squareConfig, type SquareEnv } from './config'

export type SquareErrorItem = { code?: string; category?: string; detail?: string }

export class SquareError extends Error {
  status: number
  errors: SquareErrorItem[]
  constructor(status: number, errors: SquareErrorItem[]) {
    const parts = errors.map((e) => [e.code ?? e.category, e.detail].filter(Boolean).join(': ')).filter(Boolean)
    super(`Square API error ${status}${parts.length ? ` (${parts.join('; ')})` : ''}`)
    this.name = 'SquareError'
    this.status = status
    this.errors = errors
  }
}

/** Pulls error items out of a Square error body. Handles `{errors:[...]}` and the OAuth `{error, error_description}` shape. */
export function parseSquareErrors(body: unknown): SquareErrorItem[] {
  if (!body || typeof body !== 'object') return []
  const b = body as Record<string, unknown>
  if (Array.isArray(b.errors)) {
    return b.errors
      .filter((e): e is Record<string, unknown> => !!e && typeof e === 'object')
      .map((e) => ({
        code: typeof e.code === 'string' ? e.code : undefined,
        category: typeof e.category === 'string' ? e.category : undefined,
        detail: typeof e.detail === 'string' ? e.detail : undefined,
      }))
  }
  if (typeof b.error === 'string') {
    return [{ code: b.error, detail: typeof b.error_description === 'string' ? b.error_description : undefined }]
  }
  return []
}

export type SquareFetchInit = {
  method?: string
  body?: unknown
  query?: Record<string, string>
  /** Set true for a POST that only reads (e.g. SearchOrders) so it may be retried. */
  idempotent?: boolean
}
export type SquareFetchOpts = {
  fetchFn?: typeof fetch
  maxRetries?: number
  sleep?: (ms: number) => Promise<void>
}

const RETRY_CAP_MS = 60_000
const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

function retryAfterMs(res: Response): number | null {
  const h = res.headers.get('retry-after')
  if (!h) return null
  const secs = Number(h)
  return Number.isFinite(secs) && secs >= 0 ? Math.min(secs * 1000, RETRY_CAP_MS) : null
}

function backoffMs(attempt: number): number {
  return Math.min(500 * 2 ** attempt, 8000) + Math.floor(Math.random() * 250)
}

export async function squareFetch<T = unknown>(
  env: SquareEnv,
  accessToken: string,
  path: string,
  init: SquareFetchInit = {},
  opts: SquareFetchOpts = {},
): Promise<T> {
  const fetchFn = opts.fetchFn ?? fetch
  const maxRetries = opts.maxRetries ?? 3
  const sleep = opts.sleep ?? defaultSleep
  const method = (init.method ?? (init.body !== undefined ? 'POST' : 'GET')).toUpperCase()

  const url = new URL(path.startsWith('/') ? path : `/${path}`, squareConfig(env).apiBase)
  for (const [k, v] of Object.entries(init.query ?? {})) url.searchParams.set(k, v)

  const hasKey =
    !!init.body && typeof init.body === 'object' && typeof (init.body as Record<string, unknown>).idempotency_key === 'string'
  const retryable = init.idempotent === true || ['GET', 'HEAD', 'DELETE'].includes(method) || hasKey

  const headers: Record<string, string> = {
    Authorization: `Bearer ${accessToken}`,
    'Square-Version': SQUARE_VERSION,
    'Content-Type': 'application/json',
    Accept: 'application/json',
  }
  const body = init.body !== undefined ? JSON.stringify(init.body) : undefined

  for (let attempt = 0; ; attempt++) {
    let res: Response
    try {
      res = await fetchFn(url.toString(), { method, headers, body })
    } catch {
      if (retryable && attempt < maxRetries) {
        await sleep(backoffMs(attempt))
        continue
      }
      throw new SquareError(0, [{ code: 'NETWORK_ERROR', detail: 'Could not reach Square' }])
    }
    if (res.ok) {
      const text = await res.text()
      return (text ? JSON.parse(text) : {}) as T
    }
    if ((res.status === 429 || res.status >= 500) && retryable && attempt < maxRetries) {
      await sleep(retryAfterMs(res) ?? backoffMs(attempt))
      continue
    }
    let parsed: unknown = null
    try {
      parsed = await res.json()
    } catch {
      /* non-JSON error body */
    }
    throw new SquareError(res.status, parseSquareErrors(parsed))
  }
}
