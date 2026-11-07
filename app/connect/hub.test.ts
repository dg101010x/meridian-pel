import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { CONSENT_TEXT, bannerFor, type ConnectionRow } from './copy'
import { BannerView, ConnectionCard, ConsentBlock } from './parts'

const row: ConnectionRow = {
  id: 'a',
  env: 'sandbox',
  location_name: 'Main St',
  status: 'active',
  created_at: '2026-11-04T10:00:00Z',
  last_sync_at: null,
}
const noop = () => {}

describe('consent block', () => {
  it('shows the exact consent wording', () => {
    const html = renderToStaticMarkup(createElement(ConsentBlock))
    for (const sentence of [
      'We read your sales totals per product and day, and your item prices, and nothing about your customers.',
      'We keep only those totals.',
      'Disconnecting deletes everything.',
      'In sandbox mode nothing real is read or changed.',
    ]) {
      expect(html).toContain(sentence)
    }
    expect(CONSENT_TEXT).toContain('nothing about your customers')
  })
})

describe('banner mapping', () => {
  it('maps each error code to a plain message', () => {
    for (const code of ['denied', 'state', 'no_location', 'failed']) {
      const b = bannerFor({ error: code })
      expect(b?.tone).toBe('warn')
      expect(b?.text.length).toBeGreaterThan(20)
    }
    expect(bannerFor({ error: 'denied' })?.text).not.toEqual(bannerFor({ error: 'state' })?.text)
  })
  it('falls back to the generic failure for an unknown code, and an error wins over connected', () => {
    expect(bannerFor({ error: 'weird' })?.text).toEqual(bannerFor({ error: 'failed' })?.text)
    expect(bannerFor({ error: 'denied', connected: '1' })?.tone).toBe('warn')
  })
  it('connected=1 is a good banner, nothing is nothing', () => {
    expect(bannerFor({ connected: '1' })?.tone).toBe('good')
    expect(bannerFor({})).toBeNull()
    expect(bannerFor({ connected: '0' })).toBeNull()
  })
  it('renders the banner text', () => {
    const b = bannerFor({ error: 'no_location' })!
    expect(renderToStaticMarkup(createElement(BannerView, { banner: b }))).toContain('active location')
  })
})

describe('connection card', () => {
  const render = (over: Partial<ConnectionRow>, confirming = false) =>
    renderToStaticMarkup(
      createElement(ConnectionCard, { row: { ...row, ...over }, confirming, busy: false, onAsk: noop, onCancel: noop, onConfirm: noop }),
    )
  it('shows env badge, location, dates and a Disconnect button', () => {
    const html = render({})
    expect(html).toContain('Sandbox')
    expect(html).toContain('Main St')
    expect(html).toContain('Connected on Nov 4, 2026')
    expect(html).toContain('Not synced yet')
    expect(html).not.toContain('Sales sync comes next')
    expect(html).toContain('href="/connect/a"')
    expect(html).toContain('>Open<')
    expect(html).toContain('>Disconnect<')
  })
  it('labels live connections and asks to confirm before disconnecting', () => {
    expect(render({ env: 'production' })).toContain('Live')
    const html = render({}, true)
    expect(html).toContain('Yes, disconnect')
    expect(html).not.toContain('>Disconnect<')
  })
})
