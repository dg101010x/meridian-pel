import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PriceWriteRefused, fetchCatalogVariations, setVariationPrice } from './catalog'

beforeEach(() => {
  vi.stubEnv('SQUARE_SANDBOX_APPLICATION_ID', 'x')
  vi.stubEnv('SQUARE_SANDBOX_APPLICATION_SECRET', 's')
  vi.stubEnv('SQUARE_REDIRECT_URI', 'https://example.test/cb')
})
afterEach(() => vi.unstubAllEnvs())

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 })

describe('fetchCatalogVariations', () => {
  it('flattens variations across pages with names, prices, versions and override flags', async () => {
    const fetchFn = vi
      .fn()
      .mockResolvedValueOnce(
        json({
          objects: [
            {
              type: 'ITEM',
              id: 'I1',
              item_data: {
                name: 'Latte',
                variations: [
                  { type: 'ITEM_VARIATION', id: 'V1', version: 1700000000001, item_variation_data: { item_id: 'I1', name: 'Regular', pricing_type: 'FIXED_PRICING', price_money: { amount: 450, currency: 'USD' } } },
                  {
                    type: 'ITEM_VARIATION',
                    id: 'V2',
                    version: 5,
                    item_variation_data: { name: 'Large', price_money: { amount: 550, currency: 'USD' }, location_overrides: [{ location_id: 'L1', price_money: { amount: 600, currency: 'USD' } }] },
                  },
                ],
              },
            },
            { type: 'ITEM', id: 'GONE', is_deleted: true, item_data: { name: 'Old', variations: [] } },
          ],
          cursor: 'next',
        }),
      )
      .mockResolvedValueOnce(
        json({
          objects: [
            {
              type: 'ITEM',
              id: 'I2',
              item_data: {
                name: 'Open price',
                variations: [
                  { type: 'ITEM_VARIATION', id: 'V3', item_variation_data: { name: 'Open price', pricing_type: 'VARIABLE_PRICING', location_overrides: [{ location_id: 'L1', track_inventory: true }] } },
                ],
              },
            },
            { type: 'CATEGORY', id: 'C1' },
          ],
        }),
      )
    const rows = await fetchCatalogVariations('sandbox', 'made-up-token', { fetchFn: fetchFn as unknown as typeof fetch })
    expect(rows).toEqual([
      { variation_id: 'V1', item_id: 'I1', name: 'Latte', price_cents: 450, currency: 'USD', version: 1700000000001, has_location_override_price: false },
      { variation_id: 'V2', item_id: 'I1', name: 'Latte - Large', price_cents: 550, currency: 'USD', version: 5, has_location_override_price: true },
      { variation_id: 'V3', item_id: 'I2', name: 'Open price', price_cents: null, currency: null, version: null, has_location_override_price: false },
    ])
    expect(fetchFn).toHaveBeenCalledTimes(2)
    expect(String(fetchFn.mock.calls[0][0])).toBe('https://connect.squareupsandbox.com/v2/catalog/list?types=ITEM')
    expect(String(fetchFn.mock.calls[1][0])).toBe('https://connect.squareupsandbox.com/v2/catalog/list?types=ITEM&cursor=next')
    expect(fetchFn.mock.calls[0][1].method).toBe('GET')
  })

  it('returns an empty list for an empty catalog', async () => {
    const fetchFn = vi.fn().mockResolvedValueOnce(json({}))
    expect(await fetchCatalogVariations('sandbox', 't', { fetchFn: fetchFn as unknown as typeof fetch })).toEqual([])
  })
})

describe('setVariationPrice', () => {
  const item = (overrides: Record<string, unknown> = {}, amount = 450) => ({
    type: 'ITEM',
    id: 'I1',
    version: 10,
    present_at_all_locations: true,
    item_data: {
      name: 'Latte',
      variations: [
        {
          type: 'ITEM_VARIATION',
          id: 'V1',
          version: 11,
          item_variation_data: {
            item_id: 'I1',
            name: 'Regular',
            pricing_type: 'FIXED_PRICING',
            price_money: { amount, currency: 'USD' },
            track_inventory: true,
            location_overrides: [{ location_id: 'L1', track_inventory: true }],
            ...overrides,
          },
        },
        { type: 'ITEM_VARIATION', id: 'V2', version: 12, item_variation_data: { item_id: 'I1', name: 'Large', pricing_type: 'FIXED_PRICING', price_money: { amount: 550, currency: 'USD' } } },
      ],
    },
  })
  const input = { itemId: 'I1', variationId: 'V1', expectedCents: 450, newCents: 475, currency: 'USD', idempotencyKey: 'k1' }
  const upserted = (version: number) => json({ catalog_object: { type: 'ITEM', id: 'I1', item_data: { variations: [{ type: 'ITEM_VARIATION', id: 'V1', version }] } } })

  it('sends the whole item back with only that variation price changed', async () => {
    const fetchFn = vi.fn().mockResolvedValueOnce(json({ object: item() })).mockResolvedValueOnce(upserted(20))
    const out = await setVariationPrice('sandbox', 'tok', input, { fetchFn: fetchFn as unknown as typeof fetch })
    expect(out).toEqual({ versionBefore: 11, versionAfter: 20 })
    const [url, init] = fetchFn.mock.calls[1]
    expect(String(url)).toContain('/v2/catalog/object')
    const sent = JSON.parse(init.body)
    expect(sent.idempotency_key).toBe('k1')
    expect(sent.object.version).toBe(10)
    expect(sent.object.present_at_all_locations).toBe(true)
    const [v1, v2] = sent.object.item_data.variations
    expect(v1.version).toBe(11)
    expect(v1.item_variation_data.price_money).toEqual({ amount: 475, currency: 'USD' })
    expect(v1.item_variation_data.track_inventory).toBe(true)
    expect(v1.item_variation_data.location_overrides).toEqual([{ location_id: 'L1', track_inventory: true }])
    expect(v2).toEqual(item().item_data.variations[1])
  })

  it('re-reads and retries exactly once on VERSION_MISMATCH', async () => {
    const mismatch = () => new Response(JSON.stringify({ errors: [{ code: 'VERSION_MISMATCH', category: 'INVALID_REQUEST_ERROR' }] }), { status: 400 })
    const fetchFn = vi
      .fn()
      .mockResolvedValueOnce(json({ object: item() }))
      .mockResolvedValueOnce(mismatch())
      .mockResolvedValueOnce(json({ object: item() }))
      .mockResolvedValueOnce(upserted(21))
    const out = await setVariationPrice('sandbox', 'tok', input, { fetchFn: fetchFn as unknown as typeof fetch })
    expect(out.versionAfter).toBe(21)
    expect(fetchFn).toHaveBeenCalledTimes(4)
    expect(JSON.parse(fetchFn.mock.calls[3][1].body).idempotency_key).toBe('k1-r1')

    const twice = vi
      .fn()
      .mockResolvedValueOnce(json({ object: item() }))
      .mockResolvedValueOnce(mismatch())
      .mockResolvedValueOnce(json({ object: item() }))
      .mockResolvedValueOnce(mismatch())
    await expect(setVariationPrice('sandbox', 'tok', input, { fetchFn: twice as unknown as typeof fetch })).rejects.toThrow(/VERSION_MISMATCH/)
    expect(twice).toHaveBeenCalledTimes(4)
  })

  it.each([
    ['not_fixed_price', item({ pricing_type: 'VARIABLE_PRICING' })],
    ['currency_mismatch', item({ price_money: { amount: 450, currency: 'CAD' } })],
    ['location_prices', item({ location_overrides: [{ location_id: 'L1', price_money: { amount: 500, currency: 'USD' } }] })],
    ['price_changed_in_square', item({}, 499)],
  ])('refuses without writing: %s', async (reason, obj) => {
    const fetchFn = vi.fn().mockResolvedValueOnce(json({ object: obj }))
    const err = await setVariationPrice('sandbox', 'tok', input, { fetchFn: fetchFn as unknown as typeof fetch }).catch((e) => e)
    expect(err).toBeInstanceOf(PriceWriteRefused)
    expect(err.reason).toBe(reason)
    expect(fetchFn).toHaveBeenCalledTimes(1)
  })

  it('refuses a missing item or variation', async () => {
    const gone = vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({ errors: [{ code: 'NOT_FOUND' }] }), { status: 404 }))
    expect((await setVariationPrice('sandbox', 'tok', input, { fetchFn: gone as unknown as typeof fetch }).catch((e) => e)).reason).toBe('item_not_found')
    const noVar = vi.fn().mockResolvedValueOnce(json({ object: item() }))
    const r = await setVariationPrice('sandbox', 'tok', { ...input, variationId: 'V9' }, { fetchFn: noVar as unknown as typeof fetch }).catch((e) => e)
    expect(r.reason).toBe('variation_not_found')
  })
})
