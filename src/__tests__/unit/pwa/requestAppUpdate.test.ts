/** requestAppUpdate — risky builds open the prompt, everything else applies at once. */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const holder = vi.hoisted(() => ({
  updateSW: vi.fn(async () => {}),
  setRiskyUpdatePrompt: vi.fn(),
  fetchReleaseInfo: vi.fn(),
}))

vi.mock('virtual:pwa-register', () => ({ registerSW: () => holder.updateSW }))
vi.mock('@/store', () => ({
  useAppStore: { getState: () => ({ setRiskyUpdatePrompt: holder.setRiskyUpdatePrompt }) },
}))
vi.mock('@/i18n', () => ({ default: { t: (k: string) => k } }))
vi.mock('@/pwa/release-info', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/pwa/release-info')>()),
  fetchReleaseInfo: holder.fetchReleaseInfo,
}))

describe('requestAppUpdate', () => {
  beforeEach(() => {
    vi.resetModules()
    holder.updateSW.mockClear()
    holder.setRiskyUpdatePrompt.mockClear()
    holder.fetchReleaseInfo.mockReset()
  })

  it('risky newer build: opens the prompt and does not call updateSW', async () => {
    holder.fetchReleaseInfo.mockResolvedValue({ version: '999.0.0', risky: true, id: '999.0.0' })
    const { requestAppUpdate } = await import('@/registerSW')
    await requestAppUpdate()
    expect(holder.setRiskyUpdatePrompt).toHaveBeenCalledWith({ version: '999.0.0' })
    expect(holder.updateSW).not.toHaveBeenCalled()
  })

  it('not flagged: applies immediately', async () => {
    holder.fetchReleaseInfo.mockResolvedValue({ version: '999.0.0', risky: false, id: '999.0.0' })
    const { requestAppUpdate } = await import('@/registerSW')
    await requestAppUpdate()
    expect(holder.updateSW).toHaveBeenCalledTimes(1)
    expect(holder.setRiskyUpdatePrompt).not.toHaveBeenCalled()
  })

  it('flagged but not newer than the running build: applies immediately', async () => {
    holder.fetchReleaseInfo.mockResolvedValue({ version: '0.0.1', risky: true, id: '0.0.1' })
    const { requestAppUpdate } = await import('@/registerSW')
    await requestAppUpdate()
    expect(holder.updateSW).toHaveBeenCalledTimes(1)
    expect(holder.setRiskyUpdatePrompt).not.toHaveBeenCalled()
  })

  it('fetch failed (null): fail-open, applies immediately', async () => {
    holder.fetchReleaseInfo.mockResolvedValue(null)
    const { requestAppUpdate } = await import('@/registerSW')
    await requestAppUpdate()
    expect(holder.updateSW).toHaveBeenCalledTimes(1)
  })
})
