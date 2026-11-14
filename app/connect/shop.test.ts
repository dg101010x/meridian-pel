import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { measuredView } from '@/lib/__fixtures__/view'
import { APPROVE_LABEL, APPROVE_NOTE, type Approve } from './_components/price-card'
import { ShopHeader, ShopResults, SyncPanel } from './_components/shop-body'
import { NOT_ENOUGH_DATA, estimateProblem, freshnessText, progressText, type ShopConnection, type SyncState } from './copy'

const conn: ShopConnection = {
  id: 'c1',
  env: 'sandbox',
  location_name: 'Main St',
  status: 'active',
  created_at: '2026-11-01T10:00:00Z',
  last_sync_at: null,
  sync_cursor: null,
}
const noop = () => {}
const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el)
const panel = (sync: SyncState, over: Partial<ShopConnection> = {}) =>
  html(createElement(SyncPanel, { connection: { ...conn, ...over }, sync, onSync: noop }))

describe('shop header', () => {
  it('shows badge, location, status and a link back', () => {
    const out = html(createElement(ShopHeader, { connection: conn }))
    expect(out).toContain('Sandbox')
    expect(out).toContain('Main St')
    expect(out).toContain('Connected')
    expect(out).toContain('href="/connect"')
  })
})

describe('freshness and progress copy', () => {
  it('reads the cursor day, falls back to last sync, then to not synced', () => {
    expect(freshnessText({ sync_cursor: '2026-11-03', last_sync_at: null })).toBe('Synced through Nov 3, 2026')
    expect(freshnessText({ sync_cursor: null, last_sync_at: '2026-11-04T10:00:00Z' })).toBe('Last synced Nov 4, 2026')
    expect(freshnessText({ sync_cursor: 'opaque-token', last_sync_at: null })).toBe('Not synced yet')
    expect(progressText('2026-10-14')).toBe('Reading sales through Oct 14, 2026...')
  })
})

describe('sync panel', () => {
  it('offers Sync now and shows freshness', () => {
    const out = panel({ phase: 'idle' }, { sync_cursor: '2026-11-03' })
    expect(out).toContain('Sync now')
    expect(out).toContain('Synced through Nov 3, 2026')
    expect(out).not.toContain('disabled=""')
  })
  it('shows live progress and disables the button while running', () => {
    const out = panel({ phase: 'running', through: '2026-10-14' })
    expect(out).toContain('Reading sales through Oct 14, 2026...')
    expect(out).toContain('disabled=""')
  })
  it('links back to Connect on a reconnect error', () => {
    const out = panel({ phase: 'reconnect' })
    expect(out).toContain('role="alert"')
    expect(out).toContain('Reconnect it')
    expect(out).toContain('href="/connect"')
  })
  it('shows a plain message for other errors', () => {
    expect(panel({ phase: 'error', message: 'Square did not answer as expected. Try Sync now again in a moment.' })).toContain('Square did not answer')
  })
  it('blocks syncing for a connection that needs reconnecting', () => {
    const out = panel({ phase: 'idle' }, { status: 'revoked' })
    expect(out).toContain('disabled=""')
    expect(out).toContain('needs to be reconnected')
  })
})

describe('shop results', () => {
  it('shows a calm empty state when there is no view', () => {
    const out = html(createElement(ShopResults, { view: null, note: null }))
    expect(out).toContain('Sync your sales to see price ideas')
    expect(out).not.toContain(APPROVE_LABEL)
  })

  it('shows the plain-English status instead of the empty state when there is not enough data', () => {
    const out = html(createElement(ShopResults, { view: null, note: estimateProblem('not_enough_data') }))
    expect(out).toContain('We need about 8 weeks of sales to say anything')
    expect(out).toContain(NOT_ENOUGH_DATA)
    expect(out).not.toContain('Sync your sales to see price ideas')
  })

  it('renders the fixture view with ideas, tiles, price points and runway', () => {
    const out = html(createElement(ShopResults, { view: measuredView, note: null }))
    const esc = (t: string) => t.replace(/'/g, '&#x27;')
    expect(out).toContain('Your price ideas')
    expect(out).toContain(esc(measuredView.inbox[0].headline))
    expect(out).toContain('+$30.96 to +$38.07')
    expect(out).toContain('Price floor $11.25.')
    expect(out).toContain('Floor 11.25')
    expect(out).toContain('How your shoppers react to price')
    expect(out).toContain('How well we know your shop')
    expect(out).toContain('Profit per week')
  })

  it('only offers a disabled Approve with a note that nothing changes in Square', () => {
    const out = html(createElement(ShopResults, { view: measuredView, note: null }))
    expect(out).toContain('Approve (coming next)')
    expect(APPROVE_LABEL).toBe('Approve (coming next)')
    expect(out).toContain(APPROVE_NOTE)
    expect(out).toContain('Nothing is changed in Square')
    expect(out).not.toContain('Plan this change')
    expect(out).not.toContain('Start the test')
    expect(out).not.toContain('Try a small test')
    // every action button on the page is disabled
    const buttons = out.match(/<button[^>]*>/g) ?? []
    expect(buttons.length).toBeGreaterThan(0)
    expect(buttons.every((b) => b.includes('disabled=""'))).toBe(true)
  })
})

describe('shop results with write-back on', () => {
  const approve: Approve = async () => ({ ok: true, already: false })
  const out = html(createElement(ShopResults, { view: measuredView, note: null, approve }))

  it('offers Approve with the new price on change and test ideas, not the disabled placeholder', () => {
    expect(out).toContain('Approve: set 15.23 in Square')
    expect(out).toContain('Approve: set 9.45 in Square')
    expect(out).not.toContain(APPROVE_LABEL)
    expect(out).not.toContain(APPROVE_NOTE)
  })

  it('offers nothing on a guarded idea and a disabled Approve on one below the floor', () => {
    const buttons = out.match(/<button[^>]*>[^<]*<\/button>/g) ?? []
    expect(buttons.filter((b) => b.includes('Approve:'))).toHaveLength(3)
    const soap = buttons.find((b) => b.includes('set 2.10'))
    expect(soap).toContain('disabled=""')
  })
})
