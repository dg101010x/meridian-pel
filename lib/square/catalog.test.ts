import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchCatalogVariations } from './catalog'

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
