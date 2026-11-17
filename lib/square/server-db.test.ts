import { randomBytes } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { decryptSecret } from './crypto'
import { ReconnectRequired, RefreshInProgress, deleteConnection, getValidAccessToken, logEvent, saveTokens, upsertConnection } from './server-db'

type Row = Record<string, unknown>

/** Minimal in-memory stand-in for the slice of the Supabase query builder that server-db uses. */
function fakeDb(seed: Record<string, Row[]> = {}, lockColumnMissing = false) {
  const tables: Record<string, Row[]> = { sq_connections: [], sq_tokens: [], sq_events: [], ...seed }
  const pk: Record<string, string[]> = { sq_connections: ['owner_id', 'env', 'merchant_id'], sq_tokens: ['connection_id'] }
  const db = {
    from(name: string) {
      const rows = tables[name]
      const filters: ((r: Row) => boolean)[] = []
      let returning = false
      let op: 'select' | 'update' | 'delete' | 'upsert' | 'insert' = 'select'
      let payload: Row = {}
      let result: Row | null = null
      const matches = (r: Row) => filters.every((f) => f(r))
      const run = () => {
        if (op === 'select') return { data: rows.filter(matches), error: null }
        if (op === 'update') {
          if (name === 'sq_tokens' && 'refresh_locked_until' in payload && lockColumnMissing) return { data: null, error: { message: 'column does not exist' } }
          const hit = rows.filter(matches)
          hit.forEach((r) => Object.assign(r, payload))
          return { data: returning ? hit : null, error: null }
        }
        if (op === 'delete') { tables[name] = rows.filter((r) => !matches(r)); return { data: null, error: null } }
        if (op === 'insert') { rows.push({ ...payload }); return { data: null, error: null } }
        const keys = pk[name]
        const existing = rows.find((r) => keys.every((k) => r[k] === payload[k]))
        if (existing) { Object.assign(existing, payload); result = existing } else { result = { id: `id-${rows.length + 1}`, ...payload }; rows.push(result) }
        return { data: result, error: null }
      }
      const builder: Record<string, unknown> = {
        select: () => { if (op !== 'select') returning = true; return builder },
        eq: (c: string, v: unknown) => { filters.push((r) => r[c] === v); return builder },
        lt: (c: string, v: string) => { filters.push((r) => String(r[c] ?? '-infinity') < v); return builder },
        update: (p: Row) => { op = 'update'; payload = p; return builder },
        delete: () => { op = 'delete'; return builder },
        insert: (p: Row) => { op = 'insert'; payload = p; return builder },
        upsert: (p: Row) => { op = 'upsert'; payload = p; return builder },
        single: async () => run(),
        maybeSingle: async () => { const r = run(); return { data: (r.data as Row[])?.[0] ?? null, error: null } },
        then: (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => Promise.resolve(run()).then(res, rej),
      }
      return builder
    },
  }
  return { db: db as unknown as SupabaseClient, tables }
}

const NOW = new Date('2026-11-04T00:00:00Z')
const day = 24 * 60 * 60 * 1000

beforeEach(() => {
  vi.stubEnv('SQUARE_TOKEN_KEY', randomBytes(32).toString('base64'))
  vi.stubEnv('SQUARE_SANDBOX_APPLICATION_ID', 'sb-id')
  vi.stubEnv('SQUARE_SANDBOX_APPLICATION_SECRET', 'sb-secret')
  vi.stubEnv('SQUARE_REDIRECT_URI', 'https://example.test/cb')
})
afterEach(() => vi.unstubAllEnvs())

async function connected(expiresInMs: number, withRefresh = true, status = 'active') {
  const f = fakeDb()
  const conn = await upsertConnection(f.db, { ownerId: 'u1', env: 'sandbox', merchantId: 'M1', locationId: 'L1', locationName: 'Main', currency: 'USD' })
  f.tables.sq_connections[0].status = status
  await saveTokens(f.db, conn.id, {
    accessToken: 'plain-access-1', refreshToken: withRefresh ? 'plain-refresh-1' : null,
    expiresAt: new Date(NOW.getTime() + expiresInMs), scopes: ['ORDERS_READ'],
  })
  return { ...f, conn }
}

const tokenResponse = (status: number, body: unknown) =>
  vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status })) as unknown as typeof fetch

describe('server-db', () => {
  it('upserts a connection as active and is idempotent on owner/env/merchant', async () => {
    const f = fakeDb()
    const input = { ownerId: 'u1', env: 'sandbox' as const, merchantId: 'M1', locationId: 'L1', locationName: 'Main', currency: 'USD' }
    const a = await upsertConnection(f.db, input)
    const b = await upsertConnection(f.db, { ...input, locationName: 'Renamed' })
    expect(a.status).toBe('active')
    expect(f.tables.sq_connections).toHaveLength(1)
    expect(b.location_name).toBe('Renamed')
  })

  it('stores tokens encrypted, never plain', async () => {
    const { tables } = await connected(30 * day)
    const row = tables.sq_tokens[0]
    expect(JSON.stringify(row)).not.toContain('plain-access-1')
    expect(JSON.stringify(row)).not.toContain('plain-refresh-1')
    expect(decryptSecret(row.access_ct as string)).toBe('plain-access-1')
    expect(decryptSecret(row.refresh_ct as string)).toBe('plain-refresh-1')
  })

  it('returns the stored token without calling Square when far from expiry', async () => {
    const { db, conn } = await connected(30 * day)
    const fetchFn = tokenResponse(200, {})
    const out = await getValidAccessToken(db, conn.id, { now: NOW, fetchFn })
    expect(out.accessToken).toBe('plain-access-1')
    expect(fetchFn).not.toHaveBeenCalled()
  })

  it('refreshes when expiring within 24 hours and saves the new encrypted tokens', async () => {
    const { db, conn, tables } = await connected(2 * 60 * 60 * 1000)
    const fetchFn = tokenResponse(200, { access_token: 'plain-access-2', refresh_token: 'plain-refresh-2', expires_at: '2026-12-04T00:00:00Z', merchant_id: 'M1' })
    const out = await getValidAccessToken(db, conn.id, { now: NOW, fetchFn })
    expect(out.accessToken).toBe('plain-access-2')
    expect(fetchFn).toHaveBeenCalledTimes(1)
    expect(JSON.stringify(tables.sq_tokens[0])).not.toContain('plain-access-2')
    expect(decryptSecret(tables.sq_tokens[0].access_ct as string)).toBe('plain-access-2')
    expect(tables.sq_tokens[0].expires_at).toBe('2026-12-04T00:00:00.000Z')
  })

  it('keeps the old refresh token when the refresh response has none', async () => {
    const { db, conn, tables } = await connected(1000)
    const fetchFn = tokenResponse(200, { access_token: 'plain-access-2', expires_at: '2026-12-04T00:00:00Z', merchant_id: 'M1' })
    await getValidAccessToken(db, conn.id, { now: NOW, fetchFn })
    expect(decryptSecret(tables.sq_tokens[0].refresh_ct as string)).toBe('plain-refresh-1')
  })

  it('throws ReconnectRequired and flags the connection when refresh is rejected', async () => {
    const { db, conn, tables } = await connected(1000)
    const fetchFn = tokenResponse(400, { errors: [{ code: 'INVALID_GRANT' }] })
    await expect(getValidAccessToken(db, conn.id, { now: NOW, fetchFn })).rejects.toBeInstanceOf(ReconnectRequired)
    expect(tables.sq_connections[0].status).toBe('error')
    expect(tables.sq_events[0]).toMatchObject({ kind: 'token_refresh_failed' })
  })

  it('does not force a reconnect on a transient Square outage', async () => {
    const { db, conn, tables } = await connected(1000)
    const fetchFn = tokenResponse(503, {})
    await expect(getValidAccessToken(db, conn.id, { now: NOW, fetchFn })).rejects.not.toBeInstanceOf(ReconnectRequired)
    expect(tables.sq_connections[0].status).toBe('active')
  })

  it('throws ReconnectRequired when expiring with no refresh token', async () => {
    const { db, conn } = await connected(1000, false)
    await expect(getValidAccessToken(db, conn.id, { now: NOW })).rejects.toBeInstanceOf(ReconnectRequired)
  })

  it('throws ReconnectRequired for a revoked or missing connection', async () => {
    const { db, conn } = await connected(30 * day, true, 'revoked')
    await expect(getValidAccessToken(db, conn.id, { now: NOW })).rejects.toBeInstanceOf(ReconnectRequired)
    await expect(getValidAccessToken(db, 'nope', { now: NOW })).rejects.toBeInstanceOf(ReconnectRequired)
  })

  it('deletes a connection and logs events', async () => {
    const { db, conn, tables } = await connected(30 * day)
    await logEvent(db, conn.id, 'synced', { n: 1 })
    expect(tables.sq_events).toEqual([{ connection_id: conn.id, kind: 'synced', detail: { n: 1 } }])
    await deleteConnection(db, conn.id)
    expect(tables.sq_connections).toHaveLength(0)
  })
})

describe('refresh lock', () => {
  const fresh = { access_token: 'plain-access-2', refresh_token: 'plain-refresh-2', expires_at: '2026-12-04T00:00:00Z', merchant_id: 'M1' }

  it('takes the lock, refreshes once and releases it', async () => {
    const { db, tables, conn } = await connected(day)
    const fetchFn = tokenResponse(200, fresh)
    const out = await getValidAccessToken(db, conn.id, { now: NOW, fetchFn })
    expect(out.accessToken).toBe('plain-access-2')
    expect(fetchFn).toHaveBeenCalledTimes(1)
    expect(tables.sq_tokens[0].refresh_locked_until).toBe('-infinity')
  })

  it('waits for another request that holds the lock and uses its new token instead of refreshing', async () => {
    const { db, tables, conn } = await connected(day)
    tables.sq_tokens[0].refresh_locked_until = new Date(NOW.getTime() + 20_000).toISOString()
    const fetchFn = tokenResponse(200, fresh)
    let waits = 0
    const sleep = async () => {
      waits++
      if (waits === 2) {
        // the other request finishes its refresh
        await saveTokens(db, conn.id, { accessToken: 'plain-access-other', refreshToken: 'plain-refresh-other', expiresAt: new Date(NOW.getTime() + 30 * day), scopes: [] })
        tables.sq_tokens[0].updated_at = 'later'
      }
    }
    const out = await getValidAccessToken(db, conn.id, { now: NOW, fetchFn, sleep })
    expect(out.accessToken).toBe('plain-access-other')
    expect(fetchFn).not.toHaveBeenCalled()
  })

  it('gives up with RefreshInProgress if the other request never finishes', async () => {
    const { db, tables, conn } = await connected(day)
    tables.sq_tokens[0].refresh_locked_until = new Date(NOW.getTime() + 20_000).toISOString()
    const fetchFn = tokenResponse(200, fresh)
    await expect(getValidAccessToken(db, conn.id, { now: NOW, fetchFn, sleep: async () => {} })).rejects.toBeInstanceOf(RefreshInProgress)
    expect(fetchFn).not.toHaveBeenCalled()
  })

  it('takes over a lock that has expired', async () => {
    const { db, tables, conn } = await connected(day)
    tables.sq_tokens[0].refresh_locked_until = new Date(NOW.getTime() - 1000).toISOString()
    const fetchFn = tokenResponse(200, fresh)
    expect((await getValidAccessToken(db, conn.id, { now: NOW, fetchFn })).accessToken).toBe('plain-access-2')
  })

  it('releases the lock when the refresh is rejected', async () => {
    const { db, tables, conn } = await connected(day)
    await expect(getValidAccessToken(db, conn.id, { now: NOW, fetchFn: tokenResponse(401, { error: 'invalid_grant' }) })).rejects.toBeInstanceOf(ReconnectRequired)
    expect(tables.sq_tokens[0].refresh_locked_until).toBe('-infinity')
  })

  it('still refreshes, unlocked, before the lock migration is applied', async () => {
    const f = fakeDb({}, true)
    const conn = await upsertConnection(f.db, { ownerId: 'u1', env: 'sandbox', merchantId: 'M1', locationId: 'L1', locationName: 'Main', currency: 'USD' })
    await saveTokens(f.db, conn.id, { accessToken: 'plain-access-1', refreshToken: 'plain-refresh-1', expiresAt: new Date(NOW.getTime() + day), scopes: [] })
    const fetchFn = tokenResponse(200, fresh)
    expect((await getValidAccessToken(f.db, conn.id, { now: NOW, fetchFn })).accessToken).toBe('plain-access-2')
  })
})
