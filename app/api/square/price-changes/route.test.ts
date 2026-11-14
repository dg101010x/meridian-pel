import { beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => {
  class ReconnectRequired extends Error {}
  class SquareError extends Error {
    status = 500
  }
  return {
    ReconnectRequired,
    SquareError,
    enabled: true,
    writeback: true,
    userFromRequest: vi.fn(),
    serviceClient: vi.fn(),
    approvePriceChange: vi.fn(),
    row: null as null | { id: string; owner_id: string },
  }
})

vi.mock('@/lib/square/config', () => ({ connectEnabled: () => m.enabled, writebackEnabled: () => m.writeback }))
vi.mock('@/lib/square/auth', () => ({ userFromRequest: m.userFromRequest }))
vi.mock('@/lib/square/client', () => ({ SquareError: m.SquareError }))
vi.mock('@/lib/square/server-db', () => ({ serviceClient: m.serviceClient, ReconnectRequired: m.ReconnectRequired }))
vi.mock('@/lib/square/price-changes', async (orig) => {
  const real = await orig<typeof import('@/lib/square/price-changes')>()
  return { REFUSAL_TEXT: real.REFUSAL_TEXT, approvePriceChange: m.approvePriceChange }
})

import { GET, POST } from './route'

const ID = '11111111-1111-4111-8111-111111111111'
const post = (body: unknown) =>
  new Request('https://app.test/api/square/price-changes', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer t' },
    body: JSON.stringify(body),
  })

beforeEach(() => {
  vi.resetAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  m.enabled = true
  m.writeback = true
  m.row = { id: ID, owner_id: 'u1' }
  m.userFromRequest.mockResolvedValue({ userId: 'u1', email: null })
  m.serviceClient.mockReturnValue({
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: m.row, error: null }) }) }) }),
  })
  m.approvePriceChange.mockResolvedValue({ ok: true, status: 'applied', product: 'Olive Oil', fromCents: 1450, toCents: 1523, currency: 'USD', already: false })
})

describe('GET /api/square/price-changes', () => {
  it('reports whether write-back is on, and 404s when the area is off', async () => {
    expect(await (await GET()).json()).toEqual({ enabled: true })
    m.writeback = false
    expect(await (await GET()).json()).toEqual({ enabled: false })
    m.enabled = false
    expect((await GET()).status).toBe(404)
  })
})

describe('POST /api/square/price-changes', () => {
  it('404s when the area is off and 403s when write-back is off, before any auth', async () => {
    m.enabled = false
    expect((await POST(post({ connectionId: ID, recId: 'r' }))).status).toBe(404)
    m.enabled = true
    m.writeback = false
    expect((await POST(post({ connectionId: ID, recId: 'r' }))).status).toBe(403)
    expect(m.userFromRequest).not.toHaveBeenCalled()
  })

  it('401s without a user and 400s on a bad body', async () => {
    m.userFromRequest.mockResolvedValueOnce(null)
    expect((await POST(post({ connectionId: ID, recId: 'r' }))).status).toBe(401)
    expect((await POST(post({ connectionId: 'nope', recId: 'r' }))).status).toBe(400)
    expect((await POST(post({ connectionId: ID }))).status).toBe(400)
    expect(m.approvePriceChange).not.toHaveBeenCalled()
  })

  it("404s for someone else's connection", async () => {
    m.row = { id: ID, owner_id: 'other' }
    expect((await POST(post({ connectionId: ID, recId: 'r' }))).status).toBe(404)
    expect(m.approvePriceChange).not.toHaveBeenCalled()
  })

  it('applies for the owner, passing confirm only when it is exactly true', async () => {
    const res = await POST(post({ connectionId: ID, recId: 'rec_olive_oil', confirm: 'yes', price: 1 }))
    expect(res.status).toBe(200)
    expect((await res.json()).toCents).toBe(1523)
    expect(m.approvePriceChange).toHaveBeenCalledWith(expect.anything(), { connectionId: ID, userId: 'u1', recId: 'rec_olive_oil', confirm: false })
  })

  it('turns a refusal into a 409 with plain words', async () => {
    m.approvePriceChange.mockResolvedValueOnce({ ok: false, reason: 'location_prices' })
    const res = await POST(post({ connectionId: ID, recId: 'r', confirm: true }))
    expect(res.status).toBe(409)
    const body = await res.json()
    expect(body.reason).toBe('location_prices')
    expect(body.error).toContain('Change it in Square')
  })

  it('maps reconnect and Square errors', async () => {
    m.approvePriceChange.mockRejectedValueOnce(new m.ReconnectRequired())
    expect((await (await POST(post({ connectionId: ID, recId: 'r' }))).json()).reason).toBe('reconnect')
    m.approvePriceChange.mockRejectedValueOnce(new m.SquareError())
    expect((await POST(post({ connectionId: ID, recId: 'r' }))).status).toBe(502)
  })
})
