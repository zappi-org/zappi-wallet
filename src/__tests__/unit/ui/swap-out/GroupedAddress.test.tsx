import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { GroupedAddress } from '@/ui/screens/SwapOut/GroupedAddress'
import { groupAddress, stripAddressWhitespace } from '@/ui/screens/SwapOut/payout-form'

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))

const TAPROOT = 'bc1p5cyxnuxmeuwuvkwfem96lqzszd02n6xdcjrs20cac6yqjjwudpxqkedrcr'

describe('GroupedAddress', () => {
  it('renders the whole 62-character address, untruncated, copy value without spaces', () => {
    expect(TAPROOT).toHaveLength(62)
    render(<GroupedAddress address={TAPROOT} />)
    const el = screen.getByTestId('swap-out-confirm-address')
    // Grouping is spacing only: text content (what selection/copy yields) is the raw address.
    expect(el.textContent).toBe(TAPROOT)
    expect(el.textContent).not.toMatch(/\s/)
    expect(el).not.toHaveTextContent('…')
    expect(el.className).toContain('break-all')
    expect(el.className).toContain('font-mono')
    expect(el.querySelectorAll('span')).toHaveLength(Math.ceil(62 / 4))
  })

  it('groups in four characters and strips whitespace', () => {
    expect(groupAddress('abcdefghij')).toEqual(['abcd', 'efgh', 'ij'])
    expect(stripAddressWhitespace(' ab cd\n ef\t')).toBe('abcdef')
  })
})
