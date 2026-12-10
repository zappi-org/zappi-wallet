import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createEventBus } from '@/core/events/event-bus'
import type { OnchainDepositClaim } from '@/core/domain/onchain-deposit'
import type { TransactionRepository } from '@/core/ports/driven/transaction.repository.port'
import { sat } from '@/core/domain/amount'
import { useAppStore } from '@/store'

const modules = vi.hoisted(() => ({ createCashuOnchainDepositGateway: vi.fn(), createCashuOnchainSendGateway: vi.fn() }))
vi.mock('@/modules/cashu', () => modules)

import { assembleOnchainReceive, assembleOnchainSend, onchainSha256, resolveBuildNetworks } from '@/composition/bootstrap-onchain'

const hex = (bytes: Uint8Array) => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('')

function setup() {
  const handlers: ((claim: OnchainDepositClaim) => void)[] = []
  const gateway = {
    isSupported: vi.fn(async () => true),
    createAddress: vi.fn(),
    listAddresses: vi.fn(async () => []),
    listClaims: vi.fn(async () => []),
    claim: vi.fn(async () => []),
    onClaimed: vi.fn((handler: (claim: OnchainDepositClaim) => void) => {
      handlers.push(handler)
      return vi.fn()
    }),
  }
  modules.createCashuOnchainDepositGateway.mockReturnValue(gateway)
  const txRepo = {
    save: vi.fn().mockResolvedValue(undefined),
    getById: vi.fn().mockResolvedValue(null),
    list: vi.fn().mockResolvedValue([]),
    update: vi.fn(),
  } as unknown as TransactionRepository & { save: ReturnType<typeof vi.fn> }
  const { onchainReceive } = assembleOnchainReceive({ eventBus: createEventBus(), txRepo })
  return { onchainReceive, gateway, handlers, txRepo }
}

const SAVED_MINTS = useAppStore.getState().settings.mints
beforeEach(() => {
  vi.resetAllMocks()
})
afterEach(() => {
  useAppStore.setState((s) => ({ settings: { ...s.settings, mints: SAVED_MINTS } }))
})

describe('assembleOnchainReceive', () => {
  it('returns an OnchainReceiveUseCase', () => {
    const { onchainReceive } = setup()
    for (const method of ['getDepositAddress', 'sync', 'isSupported', 'start'] as const) {
      expect(onchainReceive[method]).toBeTypeOf('function')
    }
  })

  it('builds the cashu gateway once with a real sha256 and the build networks', () => {
    setup()

    expect(modules.createCashuOnchainDepositGateway).toHaveBeenCalledOnce()
    const deps = modules.createCashuOnchainDepositGateway.mock.calls[0][0]
    // vitest is a non-prod build: mainnet + regtest
    expect(deps.allowedNetworks).toStrictEqual(['mainnet', 'regtest'])
    expect(deps.sha256).toBeTypeOf('function')
  })

  it.each([
    ['abc', 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'],
    ['', 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'],
  ])('injects a synchronous sha256 returning the raw 32 bytes (%j)', (input, expected) => {
    setup()
    const { sha256 } = modules.createCashuOnchainDepositGateway.mock.calls[0][0]

    const digest = sha256(new TextEncoder().encode(input))

    expect(digest).toBeInstanceOf(Uint8Array)
    expect(digest).toHaveLength(32)
    expect(hex(digest)).toBe(expected)
  })

  it('delegates isSupported to the gateway', async () => {
    const { onchainReceive, gateway } = setup()
    expect(await onchainReceive.isSupported('https://mint.example')).toBe(true)
    expect(gateway.isSupported).toHaveBeenCalledWith('https://mint.example')
  })

  it('start() subscribes to gateway claims and records them in the transaction repo', async () => {
    const { onchainReceive, gateway, handlers, txRepo } = setup()

    onchainReceive.start()
    handlers[0]({
      depositId: 'd1', addressId: 'q1', accountId: 'https://mint.example',
      address: 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4', amount: sat(700), completedAt: 5_000,
    })

    expect(gateway.onClaimed).toHaveBeenCalledOnce()
    await vi.waitFor(() => expect(txRepo.save).toHaveBeenCalledOnce())
    expect(txRepo.save.mock.calls[0][0]).toMatchObject({ id: 'onchain-deposit:d1', protocol: 'onchain' })
  })
})

describe('resolveAccountId (coco mint url -> the app\'s configured mint url)', () => {
  function resolver(mints: string[]) {
    useAppStore.setState((s) => ({ settings: { ...s.settings, mints } }))
    setup()
    return modules.createCashuOnchainDepositGateway.mock.calls[0][0].resolveAccountId as (url: string) => string
  }

  it.each([
    ['different host case', 'https://mint.example', 'https://Mint.Example'],
    ['explicit :443', 'https://mint.example', 'https://mint.example:443'],
    ['trailing slash', 'https://mint.example', 'https://mint.example/'],
    ['configured with port and slash', 'https://Mint.Example:443/', 'https://mint.example'],
  ])('maps to the configured entry (%s)', (_name, configured, fromCoco) => {
    expect(resolver(['https://other.test', configured])(fromCoco)).toBe(configured)
  })

  it('falls back to the given url when no configured mint matches', () => {
    expect(resolver(['https://other.test'])('https://mint.example')).toBe('https://mint.example')
  })
})

describe('assembleOnchainSend', () => {
  function sendSetup() {
    const gateway = {
      isSupported: vi.fn(async () => true),
      quote: vi.fn(async () => ({
        id: 'q1', accountId: 'https://mint.example', address: 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4',
        amountSats: 30_000, feeOptions: [{ id: 0, fee: 300, targetBlocks: 1 }], expiresAt: null,
      })),
    }
    modules.createCashuOnchainSendGateway.mockReturnValue(gateway)
    const transferLifecycle = {
      initiateTransfer: vi.fn(async () => ({ id: 'transfer-1', phase: 'awaiting_confirmation' })),
    }
    const { onchainSend } = assembleOnchainSend({ transferLifecycle: transferLifecycle as never })
    return { onchainSend, gateway, transferLifecycle }
  }

  it('returns an OnchainSendUseCase', () => {
    const { onchainSend } = sendSetup()
    for (const method of ['quote', 'send'] as const) expect(onchainSend[method]).toBeTypeOf('function')
  })

  it('builds the send gateway once with the shared sha256 and build networks', () => {
    sendSetup()
    expect(modules.createCashuOnchainSendGateway).toHaveBeenCalledOnce()
    const deps = modules.createCashuOnchainSendGateway.mock.calls[0][0]
    expect(deps.sha256).toBe(onchainSha256)
    expect(deps.allowedNetworks).toStrictEqual(resolveBuildNetworks())
    expect(deps.allowedNetworks).toStrictEqual(['mainnet', 'regtest'])
  })

  it('receive and send share the same sha256 and networks', () => {
    setup()
    sendSetup()
    const receive = modules.createCashuOnchainDepositGateway.mock.calls[0][0]
    const send = modules.createCashuOnchainSendGateway.mock.calls[0][0]
    expect(send.sha256).toBe(receive.sha256)
    expect(send.allowedNetworks).toStrictEqual(receive.allowedNetworks)
  })

  it('send() starts the transfer through the lifecycle with protocol "onchain"', async () => {
    const { onchainSend, gateway, transferLifecycle } = sendSetup()
    const { quote } = await onchainSend.quote({ accountId: 'https://mint.example', address: 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4', amountSats: 30_000 })
    await expect(onchainSend.send({ quote, feeId: 0 })).resolves.toMatchObject({ transferId: 'transfer-1' })
    expect(gateway.quote).toHaveBeenCalledOnce()
    expect(transferLifecycle.initiateTransfer).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ options: { quoteId: 'q1', feeId: 0 }, recipient: quote.address }),
      'onchain',
    )
  })
})

describe('shared onchain helpers', () => {
  it('onchainSha256 is a synchronous sha256 over raw bytes', () => {
    const digest = onchainSha256(new TextEncoder().encode('abc'))
    expect(hex(digest)).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
  })

  it('resolveBuildNetworks gives mainnet + regtest on a non-prod build', () => {
    expect(resolveBuildNetworks()).toStrictEqual(['mainnet', 'regtest'])
  })
})
