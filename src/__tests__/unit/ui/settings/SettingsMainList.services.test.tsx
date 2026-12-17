import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { Bitcoin } from 'lucide-react'
import { SettingsMainList } from '@/ui/screens/Settings/SettingsMainList'
import type { MoreService } from '@/ui/config/more-services'

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
vi.mock('@/registerSW', () => ({ checkForAppUpdate: vi.fn(), updateSW: vi.fn(), requestAppUpdate: vi.fn() }))

const service: MoreService = {
  id: 'swap',
  titleKey: 'nav.more',
  descKey: 'nav.more',
  Icon: Bitcoin,
  screen: 'send',
  enabled: true,
}

describe('SettingsMainList services section', () => {
  it('puts services above the settings categories', () => {
    render(<SettingsMainList onNavigate={vi.fn()} onOpenLogout={vi.fn()} onOpenService={vi.fn()} services={[service]} />)
    const row = screen.getByTestId('more-service-row')
    const firstCategory = screen.getAllByTestId('settings-category-row')[0]
    expect(row.compareDocumentPosition(firstCategory) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('shows no services block when nothing is enabled (looks like the old settings list)', () => {
    render(<SettingsMainList onNavigate={vi.fn()} onOpenLogout={vi.fn()} onOpenService={vi.fn()} services={[]} />)
    expect(screen.queryByTestId('more-service-row')).toBeNull()
    expect(screen.queryByText('more.services')).toBeNull()
    expect(screen.getAllByTestId('settings-category-row').length).toBeGreaterThan(0)
  })
})

describe('SettingsMainList logout', () => {
  it('is outlined red with a white fill, not a filled red button the glass nav bar would tint', () => {
    const onOpenLogout = vi.fn()
    render(<SettingsMainList onNavigate={vi.fn()} onOpenLogout={onOpenLogout} onOpenService={vi.fn()} services={[]} />)
    const logout = screen.getByTestId('settings-logout')
    expect(logout).toHaveTextContent('settings.logout')
    expect(logout.className).toContain('text-accent-danger')
    expect(logout.className).toContain('border-accent-danger')
    expect(logout.className).not.toContain('bg-accent-danger')
    fireEvent.click(logout)
    expect(onOpenLogout).toHaveBeenCalledTimes(1)
  })
})
