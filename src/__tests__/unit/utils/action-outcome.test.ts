import { describe, it, expect } from 'vitest'
import { actionOutcome } from '@/utils/contact-relation'

describe('actionOutcome', () => {
  it('is sent when the message went out', () => {
    expect(actionOutcome({ ok: true, value: { delivered: true } })).toBe('sent')
  })
  it('is kept when the change stands but the message did not reach them', () => {
    expect(actionOutcome({ ok: true, value: { delivered: false } })).toBe('kept')
  })
  it('is failed when nothing changed', () => {
    expect(actionOutcome({ ok: false })).toBe('failed')
  })
})
