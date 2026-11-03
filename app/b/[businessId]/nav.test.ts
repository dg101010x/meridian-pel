import { describe, expect, it } from 'vitest'
import { isActive, navItems, sectionLabel } from './nav'

describe('navItems', () => {
  it('links each section under the business id', () => {
    const items = navItems('abc')
    expect(items.map((i) => i.href)).toEqual(['/b/abc/home', '/b/abc/products', '/b/abc/data', '/b/abc/team', '/b/abc/settings'])
    expect(items.map((i) => i.label)).toEqual(['Home', 'Products', 'Data', 'Team', 'Settings'])
  })
})

describe('isActive', () => {
  it('matches the page itself and pages below it', () => {
    expect(isActive('/b/abc/products', '/b/abc/products')).toBe(true)
    expect(isActive('/b/abc/products/Green%20tea', '/b/abc/products')).toBe(true)
    expect(isActive('/b/abc/products/', '/b/abc/products')).toBe(true)
  })
  it('does not match other sections or longer sibling names', () => {
    expect(isActive('/b/abc/data', '/b/abc/products')).toBe(false)
    expect(isActive('/b/abc/products-old', '/b/abc/products')).toBe(false)
    expect(isActive('/b/xyz/products', '/b/abc/products')).toBe(false)
    expect(isActive(null, '/b/abc/home')).toBe(false)
  })
})

describe('sectionLabel', () => {
  it('names the current section', () => {
    expect(sectionLabel('/b/abc/settings', 'abc')).toBe('Settings')
    expect(sectionLabel('/b/abc', 'abc')).toBe('')
  })
})
