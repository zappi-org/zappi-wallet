import { describe, it, expect } from 'vitest'
import { agoLabel, durationLabel } from '@/utils/relative-time'

const MIN = 60_000
const HOUR = 60 * MIN
const DAY = 24 * HOUR

describe('durationLabel', () => {
  it('uses the largest unit that fits, and at least a minute', () => {
    expect(durationLabel(23 * HOUR + 55 * MIN, 'en')).toBe('23 hours')
    expect(durationLabel(3 * DAY + 5 * HOUR, 'en')).toBe('3 days')
    expect(durationLabel(5 * MIN, 'en')).toBe('5 minutes')
    expect(durationLabel(10_000, 'en')).toBe('1 minute')
  })

  it('is written in the language asked for', () => {
    expect(durationLabel(23 * HOUR, 'ko')).toBe('23시간')
  })
})

describe('agoLabel', () => {
  it('says how long ago in one unit', () => {
    expect(agoLabel(10_000, 'en')).toBe('now')
    expect(agoLabel(3 * HOUR, 'en')).toBe('3 hours ago')
    expect(agoLabel(2 * DAY + HOUR, 'en')).toBe('2 days ago')
    expect(agoLabel(DAY, 'en')).toBe('yesterday')
  })
})
