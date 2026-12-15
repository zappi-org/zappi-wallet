import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { Bitcoin } from 'lucide-react'
import { MoreServicesSection } from '@/ui/screens/Settings/MoreServicesSection'
import type { MoreService } from '@/ui/config/more-services'

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))

const svc = (id: string): MoreService => ({
  id,
  titleKey: 'nav.more',
  descKey: 'nav.more',
  Icon: Bitcoin,
  screen: 'send',
  enabled: true,
})

describe('MoreServicesSection', () => {
  it('renders nothing when no service is visible', () => {
    const { container } = render(<MoreServicesSection services={[]} onOpenService={vi.fn()} />)
    expect(container).toBeEmptyDOMElement()
  })

  it('renders a header and one row per service, and opens the service screen on tap', () => {
    const onOpenService = vi.fn()
    render(<MoreServicesSection services={[svc('a'), svc('b')]} onOpenService={onOpenService} />)
    expect(screen.getByText('more.services')).toBeInTheDocument()
    const rows = screen.getAllByTestId('more-service-row')
    expect(rows).toHaveLength(2)
    fireEvent.click(rows[1])
    expect(onOpenService).toHaveBeenCalledWith('send')
  })
})
