import { describe, expect, it } from 'vitest'
import { problemWith, type Draft } from './validate'

const ok: Draft = { name: 'Corner Shop', description: 'We sell tea and biscuits to people nearby.', industry: 'grocery', scope: 'local' }

describe('problemWith', () => {
  it('accepts a normal profile', () => expect(problemWith(ok)).toBeNull())
  it('needs a name', () => expect(problemWith({ ...ok, name: '   ' })).toMatch(/name/))
  it('caps the name at 120 characters', () => expect(problemWith({ ...ok, name: 'x'.repeat(121) })).toMatch(/120/))
  it('needs a description', () => expect(problemWith({ ...ok, description: ' ' })).toMatch(/description/i))
  it('caps the description at 25 words', () => {
    expect(problemWith({ ...ok, description: Array(25).fill('a').join(' ') })).toBeNull()
    expect(problemWith({ ...ok, description: Array(26).fill('a').join(' ') })).toMatch(/25 words/)
  })
})
