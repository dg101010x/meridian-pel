import { describe, expect, it, vi, afterEach } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { signPayload, signedBody, storeInsight, storeResults } from './results-store'

const row = { business_id: 'b1', scope: 'data' as const, body: 'x', model: 'template-v1', grounding: {} }

function fakeUser(reply: { data: unknown; error: { message: string } | null }) {
  const rpc = vi.fn(async () => reply)
  return { client: { rpc } as unknown as SupabaseClient, rpc }
}

afterEach(() => vi.unstubAllEnvs())

describe('signPayload', () => {
  it('is hex HMAC-SHA256, the same as extensions.hmac(payload, key, sha256) in Postgres', () => {
    // RFC 4231 test case 2.
    expect(signPayload('what do ya want for nothing?', 'Jefe')).toBe(
      '5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843',
    )
  })

  it('stamps signed_at into the signed text', () => {
    const body = JSON.parse(signedBody({ business_id: 'b1' }, new Date('2026-10-20T00:00:00Z')))
    expect(body).toEqual({ business_id: 'b1', signed_at: '2026-10-20T00:00:00.000Z' })
  })
})

describe('storeInsight without a service role', () => {
  it('signs the exact payload it sends', async () => {
    vi.stubEnv('RESULTS_SIGNING_KEY', 'k')
    const { client, rpc } = fakeUser({ data: 'id-1', error: null })
    expect(await storeInsight(null, client, row)).toEqual({ ok: true, id: 'id-1' })
    const [fn, args] = rpc.mock.calls[0] as unknown as [string, { p_table: string; p_payload: string; p_signature: string }]
    expect(fn).toBe('store_signed_result')
    expect(args.p_table).toBe('ai_insights')
    expect(args.p_signature).toBe(signPayload(args.p_payload, 'k'))
    expect(JSON.parse(args.p_payload)).toMatchObject(row)
  })

  it('reports a refusal from the database instead of throwing', async () => {
    vi.stubEnv('RESULTS_SIGNING_KEY', 'k')
    const { client } = fakeUser({ data: null, error: { message: 'invalid signature' } })
    expect(await storeInsight(null, client, row)).toEqual({ ok: false, reason: 'invalid signature' })
  })

  it('does nothing without a key', async () => {
    vi.stubEnv('RESULTS_SIGNING_KEY', '')
    const { client, rpc } = fakeUser({ data: 'id', error: null })
    expect((await storeInsight(null, client, row)).ok).toBe(false)
    expect(rpc).not.toHaveBeenCalled()
  })
})

describe('storeResults', () => {
  it('writes one signed row per result', async () => {
    vi.stubEnv('RESULTS_SIGNING_KEY', 'k')
    const { client, rpc } = fakeUser({ data: 'id', error: null })
    const rows = [
      { business_id: 'b1', upload_id: 'u1', kind: 'elasticity' as const, payload: { a: 1 } },
      { business_id: 'b1', upload_id: 'u1', kind: 'forecast' as const, payload: { b: 2 } },
    ]
    const out = await storeResults(null, client, rows)
    expect(out).toEqual([{ ok: true, id: 'id' }, { ok: true, id: 'id' }])
    expect(rpc).toHaveBeenCalledTimes(2)
  })
})
