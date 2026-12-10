import { createHmac } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { describe, expect, it } from 'vitest'
import { handleEvent, verifySignature } from './webhook'

const KEY = 'made-up-webhook-key'
const URL_ = 'https://example.test/api/square/webhook'
const sign = (body: string, url = URL_, key = KEY) => createHmac('sha256', key).update(url + body).digest('base64')

describe('verifySignature', () => {
  const body = '{"type":"oauth.authorization.revoked","merchant_id":"M1"}'
  it('accepts a correct signature', () => {
    expect(verifySignature({ rawBody: body, header: sign(body), url: URL_, key: KEY })).toBe(true)
  })
  it('rejects a changed body, URL, key, or a missing header', () => {
    const good = sign(body)
    expect(verifySignature({ rawBody: body + ' ', header: good, url: URL_, key: KEY })).toBe(false)
    expect(verifySignature({ rawBody: body, header: good, url: URL_ + '/x', key: KEY })).toBe(false)
    expect(verifySignature({ rawBody: body, header: good, url: URL_, key: 'other' })).toBe(false)
    expect(verifySignature({ rawBody: body, header: null, url: URL_, key: KEY })).toBe(false)
    expect(verifySignature({ rawBody: body, header: 'not-base64!!', url: URL_, key: KEY })).toBe(false)
    expect(verifySignature({ rawBody: body, header: good, url: '', key: KEY })).toBe(false)
  })
})

type Row = Record<string, unknown>
function fakeDb(connections: Row[]) {
  const tables: Record<string, Row[]> = { sq_connections: connections, sq_tokens: [], sq_events: [] }
  for (const c of connections) tables.sq_tokens.push({ connection_id: c.id, access_ct: 'x' })
  const db = {
    from(name: string) {
      const filters: ((r: Row) => boolean)[] = []
      let op = 'select'
      let payload: Row = {}
      const run = () => {
        const hit = tables[name].filter((r) => filters.every((f) => f(r)))
        if (op === 'update') hit.forEach((r) => Object.assign(r, payload))
        if (op === 'delete') tables[name] = tables[name].filter((r) => !hit.includes(r))
        if (op === 'insert') tables[name].push(payload)
        return { data: op === 'select' ? hit : null, error: null }
      }
      const b: Record<string, unknown> = {
        select: () => b,
        eq: (c: string, v: unknown) => { filters.push((r) => r[c] === v); return b },
        update: (p: Row) => { op = 'update'; payload = p; return b },
        delete: () => { op = 'delete'; return b },
        insert: (p: Row) => { op = 'insert'; payload = p; return b },
        then: (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => Promise.resolve(run()).then(res, rej),
      }
      return b
    },
  }
  return { db: db as unknown as SupabaseClient, tables }
}

describe('handleEvent', () => {
  const rows = () => [
    { id: 'c1', merchant_id: 'M1', status: 'active' },
    { id: 'c2', merchant_id: 'M2', status: 'active' },
  ]

  it('revokes only the named merchant and erases its tokens', async () => {
    const { db, tables } = fakeDb(rows())
    const out = await handleEvent(db, { type: 'oauth.authorization.revoked', merchant_id: 'M1' })
    expect(out).toEqual({ handled: true, kind: 'oauth.authorization.revoked', connections: 1 })
    expect(tables.sq_connections.map((c) => c.status)).toEqual(['revoked', 'active'])
    expect(tables.sq_tokens.map((t) => t.connection_id)).toEqual(['c2'])
    expect(tables.sq_events).toEqual([{ connection_id: 'c1', kind: 'revoked_by_merchant', detail: {} }])
  })

  it('is safe to receive twice', async () => {
    const { db, tables } = fakeDb(rows())
    const ev = { type: 'oauth.authorization.revoked', merchant_id: 'M1' }
    await handleEvent(db, ev)
    await expect(handleEvent(db, ev)).resolves.toMatchObject({ handled: true })
    expect(tables.sq_connections[0].status).toBe('revoked')
  })

  it('acknowledges unknown merchants, other events and junk without touching anything', async () => {
    const { db, tables } = fakeDb(rows())
    expect(await handleEvent(db, { type: 'oauth.authorization.revoked', merchant_id: 'NOPE' })).toMatchObject({ handled: true, connections: 0 })
    expect(await handleEvent(db, { type: 'order.updated', merchant_id: 'M1' })).toEqual({ handled: false, kind: 'order.updated', connections: 0 })
    expect(await handleEvent(db, null)).toEqual({ handled: false, kind: 'unknown', connections: 0 })
    expect(await handleEvent(db, { type: 'oauth.authorization.revoked', merchant_id: '' })).toMatchObject({ handled: false })
    expect(tables.sq_connections.every((c) => c.status === 'active')).toBe(true)
    expect(tables.sq_tokens).toHaveLength(2)
  })
})
