import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'

import { MyQrSheet } from '@/ui/screens/Contacts/AddContactSheets'

const copy = vi.fn()
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
vi.mock('@/ui/hooks/use-copy-feedback', () => ({ useCopyFeedback: () => ({ isCopied: () => false, copy, share: vi.fn() }) }))
vi.mock('@/ui/components/common/QrScannerModal', () => ({ QrScannerModal: () => null }))
vi.mock('@/ui/components/common/QRCodeDisplay', () => ({ QRCodeDisplay: ({ value }: { value: string }) => <svg data-testid="qr" data-value={value} /> }))
vi.mock('@/ui/components/common/BottomSheet', () => ({ BottomSheet: ({ isOpen, children }: { isOpen: boolean; children: ReactNode }) => (isOpen ? <div>{children}</div> : null) }))

const props = { isOpen: true, onClose: vi.fn(), name: 'Me', npub: 'npub1abc', link: 'nostr:nprofile1xyz' }

describe('MyQrSheet', () => {
  it('copies the link when the QR is tapped', async () => {
    copy.mockClear()
    render(<MyQrSheet {...props} />)
    await userEvent.click(screen.getByTestId('qr'))
    expect(copy).toHaveBeenCalledWith('nostr:nprofile1xyz')
  })

  it('has no tappable QR without a link', () => {
    render(<MyQrSheet {...props} link="" />)
    expect(screen.queryByTestId('qr')).toBeNull()
  })
})
