import { randomBytes } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

// A stand-in for the user's Supabase client: who is signed in, whether they are allowlisted, and their membership.
const world = vi.hoisted(() => ({
  user: { id: 'u1' } as { id: string } | null,
  allowed: true,
  business: { id: 'b1', industry: 'cafe', competition_scope: 'local' } as Record<string, unknown> | null,
  role: 'owner' as 'owner' | 'member' | null,
}))

vi.mock('@/lib/supabase-server', () => {
  const chain = (table: string) => {
    const q = {
      select: () => q,
      eq: () => q,
      order: () => q,
      limit: () => q,
      maybeSingle: async () => {
        if (table === 'businesses') return { data: world.business, error: null }
        if (table === 'business_members') return { data: world.role ? { role: world.role } : null, error: null }
        return { data: null, error: null }
      },
    }
    return q
  }
  const client = {
    auth: { getUser: async () => (world.user ? { data: { user: world.user }, error: null } : { data: { user: null }, error: { message: 'bad jwt' } }) },
    rpc: async (name: string) => (name === 'is_allowed' ? { data: world.allowed, error: null } : { data: null, error: { message: 'unexpected rpc' } }),
    from: chain,
  }
  return {
    createUserClient: () => client,
    createAdminClient: () => null,
    bearerToken: (h: string | null) => h?.match(/^Bearer\s+(.+)$/i)?.[1] ?? null,
  }
})

import { POST as start } from './square/start/route'
import { GET as callback } from './square/callback/route'
import { POST as sync } from './[provider]/sync/route'
import { POST as disconnect } from './[provider]/disconnect/route'
import { GET as config } from './config/route'
import { POST as priceChange } from '../price-changes/route'

const post = (path: string, body: unknown, auth = true) =>
  new NextRequest(`https://app.test${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(auth ? { Authorization: 'Bearer user-jwt' } : {}) },
    body: JSON.stringify(body),
  })
const params = (provider: string) => ({ params: Promise.resolve({ provider }) })

const ENV = ['SQUARE_APPLICATION_ID', 'SQUARE_APPLICATION_SECRET', 'CONNECTOR_TOKEN_KEY', 'SQUARE_ENV'] as const
function configure(on: boolean) {
  for (const k of ENV) delete process.env[k]
  if (on) {
    process.env.SQUARE_APPLICATION_ID = 'sq0idp-app'
    process.env.SQUARE_APPLICATION_SECRET = 'sq0csp-secret'
    process.env.CONNECTOR_TOKEN_KEY = randomBytes(32).toString('base64')
  }
}

beforeEach(() => {
  Object.assign(world, { user: { id: 'u1' }, allowed: true, business: { id: 'b1', industry: 'cafe', competition_scope: 'local' }, role: 'owner' })
  configure(true)
})
afterEach(() => configure(false))

const all = () => [
  () => start(post('/api/connect/square/start', { businessId: 'b1', consent: true })),
  () => sync(post('/api/connect/square/sync', { businessId: 'b1' }), params('square')),
  () => disconnect(post('/api/connect/square/disconnect', { businessId: 'b1' }), params('square')),
  () => priceChange(post('/api/price-changes', { businessId: 'b1', productId: 'Latte', newPrice: 5 })),
]

describe('connector routes', () => {
  it('say Square is not set up when keys are missing', async () => {
    configure(false)
    for (const run of all()) {
      const res = await run()
      expect(res.status).toBe(503)
      expect((await res.json()).error).toMatch(/Square is not set up yet/)
    }
    expect(await (await config(new NextRequest('https://app.test/api/connect/config'))).json()).toEqual({ square: false })
  })

  it('treat a bad CONNECTOR_TOKEN_KEY as not set up', async () => {
    process.env.CONNECTOR_TOKEN_KEY = 'too-short'
    expect((await all()[0]()).status).toBe(503)
  })

  it('refuse without sign-in', async () => {
    const runs = [
      () => start(post('/api/connect/square/start', { businessId: 'b1', consent: true }, false)),
      () => sync(post('/api/connect/square/sync', { businessId: 'b1' }, false), params('square')),
      () => disconnect(post('/api/connect/square/disconnect', { businessId: 'b1' }, false), params('square')),
      () => priceChange(post('/api/price-changes', { businessId: 'b1', productId: 'Latte', newPrice: 5 }, false)),
    ]
    for (const run of runs) expect((await run()).status).toBe(401)
    world.user = null
    for (const run of all()) expect((await run()).status).toBe(401)
  })

  it('refuse someone not on the allowlist', async () => {
    world.allowed = false
    for (const run of all()) expect((await run()).status).toBe(403)
  })

  it('refuse someone who is not a member of the business', async () => {
    world.business = null
    world.role = null
    for (const run of all()) expect((await run()).status).toBe(404)
  })

  it('let only the owner connect, disconnect or change a price', async () => {
    world.role = 'member'
    const [s, , d, p] = all()
    for (const run of [s, d, p]) {
      const res = await run()
      expect(res.status).toBe(403)
      expect((await res.json()).error).toMatch(/Only the owner/)
    }
  })

  it('refuse to start without consent', async () => {
    const res = await start(post('/api/connect/square/start', { businessId: 'b1' }))
    expect(res.status).toBe(400)
    expect((await res.json()).error).toMatch(/Tick the box/)
  })

  it('start answers the Square URL and sets an httpOnly cookie scoped to the callback', async () => {
    const res = await start(post('/api/connect/square/start', { businessId: 'b1', consent: true }))
    expect(res.status).toBe(200)
    const { url } = await res.json()
    expect(url).toMatch(/^https:\/\/connect\.squareupsandbox\.com\/oauth2\/authorize\?/)
    const cookie = res.headers.get('set-cookie') ?? ''
    expect(cookie).toMatch(/meridian_square_oauth=v1\./)
    expect(cookie).toMatch(/HttpOnly/i)
    expect(cookie).toMatch(/Path=\/api\/connect\/square\/callback/)
    expect(cookie).not.toContain('user-jwt')
  })

  it('callback rejects a forged state with a plain message', async () => {
    const res = await callback(new NextRequest('https://app.test/api/connect/square/callback?code=c&state=forged.sig'))
    expect(res.status).toBe(303)
    const loc = new URL(res.headers.get('location')!)
    expect(loc.searchParams.get('connect_error')).toMatch(/expired/)
  })

  it('sync refuses providers that are not built', async () => {
    const res = await sync(post('/api/connect/clover/sync', { businessId: 'b1' }), params('clover'))
    expect(res.status).toBe(404)
  })

  it('price change refuses a bad price before touching Square', async () => {
    const res = await priceChange(post('/api/price-changes', { businessId: 'b1', productId: 'Latte', newPrice: -1 }))
    expect(res.status).toBe(400)
  })

  it('config says yes when set up', async () => {
    expect(await (await config(new NextRequest('https://app.test/api/connect/config'))).json()).toEqual({ square: true })
  })
})
