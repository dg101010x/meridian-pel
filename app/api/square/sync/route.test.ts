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
    userFromRequest: vi.fn(),
    serviceClient: vi.fn(),
    syncConnection: vi.fn(),
    runEstimate: vi.fn(),
    row: null as null | { id: string; owner_id: string },
  }
})

vi.mock('@/lib/square/config', () => ({ connectEnabled: () => m.enabled }))
vi.mock('@/lib/square/auth', () => ({ userFromRequest: m.userFromRequest }))
vi.mock('@/lib/square/client', () => ({ SquareError: m.SquareError }))
vi.mock('@/lib/square/server-db', () => ({ serviceClient: m.serviceClient, ReconnectRequired: m.ReconnectRequired }))
vi.mock('@/lib/square/sync', () => ({ syncConnection: m.syncConnection }))
vi.mock('@/lib/square/estimate', () => ({ runEstimate: m.runEstimate }))

import { POST } from './route'

const ID = '11111111-1111-4111-8111-111111111111'
const post = (body: unknown) =>
  new Request('https://app.test/api/square/sync', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer t' },
    body: JSON.stringify(body),
  })

beforeEach(() => {
  vi.resetAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  m.enabled = true
  m.row = { id: ID, owner_id: 'u1' }
  m.userFromRequest.mockResolvedValue({ userId: 'u1', email: null })
  m.serviceClient.mockReturnValue({
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: m.row, error: null }) }) }) }),
  })
  m.syncConnection.mockResolvedValue({ done: false, throughDay: '2026-10-14', daysWritten: 14, catalogRows: 0 })
  m.runEstimate.mockResolvedValue({ ok: true, computedAt: 'x', rows: 3 })
})

describe('POST /api/square/sync', () => {
  it('answers 404 when the feature is off, before doing anything', async () => {
    m.enabled = false
    expect((await POST(post({ connectionId: ID }))).status).toBe(404)
    expect(m.userFromRequest).not.toHaveBeenCalled()
  })

  it('answers 401 without a valid user', async () => {
    m.userFromRequest.mockResolvedValue(null)
    expect((await POST(post({ connectionId: ID }))).status).toBe(401)
    expect(m.syncConnection).not.toHaveBeenCalled()
  })

  it('answers 400 for a missing or malformed connectionId', async () => {
    expect((await POST(post({}))).status).toBe(400)
    expect((await POST(post({ connectionId: 'nope' }))).status).toBe(400)
  })

  it('answers 404 for a connection owned by someone else, or missing', async () => {
    m.row = { id: ID, owner_id: 'someone-else' }
    expect((await POST(post({ connectionId: ID }))).status).toBe(404)
    m.row = null
    expect((await POST(post({ connectionId: ID }))).status).toBe(404)
    expect(m.syncConnection).not.toHaveBeenCalled()
  })

  it('syncs up to 3 chunks and does not estimate until done', async () => {
    const res = await POST(post({ connectionId: ID }))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ done: false, throughDay: '2026-10-14', daysWritten: 14 })
    expect(m.syncConnection).toHaveBeenCalledWith(expect.anything(), ID, { maxChunks: 3 })
    expect(m.runEstimate).not.toHaveBeenCalled()
  })

  it('runs the estimate once done and reports its outcome', async () => {
    m.syncConnection.mockResolvedValue({ done: true, throughDay: '2026-11-04', daysWritten: 5, catalogRows: 2 })
    expect(await (await POST(post({ connectionId: ID }))).json()).toEqual({
      done: true,
      throughDay: '2026-11-04',
      daysWritten: 5,
      estimate: { ok: true },
    })
    m.runEstimate.mockResolvedValue({ ok: false, reason: 'not_enough_data' })
    expect((await (await POST(post({ connectionId: ID }))).json()).estimate).toEqual({ ok: false, reason: 'not_enough_data' })
    m.runEstimate.mockRejectedValue(new Error('db secret'))
    const body = await (await POST(post({ connectionId: ID }))).json()
    expect(body.estimate).toEqual({ ok: false, reason: 'engine_failed' })
    expect(JSON.stringify(body)).not.toContain('secret')
  })

  it('maps ReconnectRequired to 409 reconnect', async () => {
    m.syncConnection.mockRejectedValue(new m.ReconnectRequired('Token refresh failed'))
    const res = await POST(post({ connectionId: ID }))
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'reconnect' })
  })

  it('maps Square and other failures to a plain 502 without internals', async () => {
    m.syncConnection.mockRejectedValue(new m.SquareError('upstream SECRET detail'))
    let res = await POST(post({ connectionId: ID }))
    expect(res.status).toBe(502)
    expect(JSON.stringify(await res.json())).not.toContain('SECRET')
    m.syncConnection.mockRejectedValue(new Error('stack SECRET'))
    res = await POST(post({ connectionId: ID }))
    expect(res.status).toBe(502)
    expect(JSON.stringify(await res.json())).not.toContain('SECRET')
  })
})
