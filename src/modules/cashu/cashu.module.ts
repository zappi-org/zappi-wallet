/**
 * CashuModule — WalletModule 구현체
 *
 * CashuBackend + Lightning/Ecash adapters를 조립하여
 * WalletModule port를 구현하는 Driven Adapter.
 *
 * destination을 보고 프로토콜 판단 + 적절한 adapter 위임.
 * PaymentService는 destination 내용을 모름 — module에 위임할 뿐.
 *
 * internal/ (Coco SDK)을 직접 import하지 않음 — factory가 담당.
 */

import type {
  WalletModule,
  ModuleBalance,
  ModuleCapability,
  SendParams as ModuleSendParams,
  SendResult as ModuleSendResult,
} from '@/core/ports/driven/wallet-module.port'
import type { PaymentMethodAdapter } from '@/core/ports/driven/payment-method.port'
import type { ProofStateResult } from '@/core/ports/driven/send-token-operator.port'
import type { EventBus } from '@/core/events/event-bus'
import { sat, add } from '@/core/domain/amount'
import {
  CashuBolt11Adapter,
  type LightningBackend,
} from './adapters/cashu-bolt11.adapter'
import {
  CashuBolt12Adapter,
  type Bolt12Backend,
} from './adapters/cashu-bolt12.adapter'
import {
  CashuEcashAdapter,
  type EcashBackend,
} from './adapters/cashu-ecash.adapter'

// ─── Module-level backend interface (DI용) ───

export interface CashuModuleBackend extends LightningBackend, Bolt12Backend, EcashBackend {
  getBalances(): Promise<{ [mintUrl: string]: number }>
  heldAmounts(mintUrl: string, operationIds: string[]): Promise<Record<string, number>>
  checkMeltSettlement(operationId: string): Promise<{ state: string }>
  restoreWallet(mintUrl: string): Promise<void>
  recoverPendingQuotes(): Promise<{ recovered: number; failed: number; expired: number }>
  storeOfflineToken(token: string, amount: number, mintUrl: string, dleqStatus: 'valid' | 'missing'): Promise<string>
  inspectInput(token: string): Promise<import('@/core/ports/driven/payment-method.port').InputInspection>
  abandonMintQuote(mintUrl: string, quoteId: string): Promise<void>
  checkProofStates(token: string): Promise<ProofStateResult>
  mintAndReceive(quoteId: string, mintUrl: string, amount: number): Promise<void>
}

// ─── Module ───

export class CashuModule implements WalletModule {
  readonly id = 'cashu'
  readonly displayName = 'Cashu'

  private bolt11Adapter!: CashuBolt11Adapter
  private bolt12Adapter!: CashuBolt12Adapter
  private ecashAdapter!: CashuEcashAdapter
  private adapters: PaymentMethodAdapter[] = []
  private initialized = false
  private eventHandlers = new Map<string, Set<(...args: unknown[]) => void>>()

  constructor(
    private backend: CashuModuleBackend,
    private eventBus?: EventBus,
  ) {}

  async initialize(): Promise<void> {
    this.bolt11Adapter = new CashuBolt11Adapter(this.backend)
    this.bolt12Adapter = new CashuBolt12Adapter(this.backend)
    this.ecashAdapter = new CashuEcashAdapter(this.backend, undefined, undefined, this.eventBus)
    this.adapters = [this.bolt11Adapter, this.bolt12Adapter, this.ecashAdapter]
    this.initialized = true
  }

  async dispose(): Promise<void> {
    this.adapters = []
    this.eventHandlers.clear()
    this.initialized = false
  }

  isEnabled(): boolean {
    return this.initialized
  }

  // ─── Send (프로토콜 판단 + adapter 위임) ───

  // NUT-18 requests do not route through here: RouteExecutionService owns that
  // flow end to end (mint → deliver → roll back on failure).
  private readonly protocolRoutes = [
    { test: isBolt12Offer, handler: (p: ModuleSendParams) => this.sendViaBolt12(p) },
    { test: isLightning, handler: (p: ModuleSendParams) => this.sendViaLightning(p) },
  ]

  async send(params: ModuleSendParams): Promise<ModuleSendResult> {
    if (!params.destination) {
      return this.createToken(params)
    }
    const route = this.protocolRoutes.find(r => r.test(params.destination!))
    if (!route) {
      throw new Error(`Unsupported destination format: ${params.destination.substring(0, 10)}...`)
    }
    return route.handler(params)
  }

  private async createToken(params: ModuleSendParams): Promise<ModuleSendResult> {
    const prepared = await this.ecashAdapter.prepareSend({
      accountId: params.accountId,
      amount: params.amount,
      memo: params.memo,
      options: params.options,
    })
    const result = await this.ecashAdapter.executeSend(prepared.id)
    return {
      operationId: prepared.id,
      method: 'cashu:ecash',
      protocol: 'cashu-token',
      state: 'completed',
      data: { token: result.data?.token },
    }
  }

  private async sendViaLightning(params: ModuleSendParams): Promise<ModuleSendResult> {
    const prepared = await this.bolt11Adapter.prepareSend({
      destination: params.destination,
      amount: params.amount,
      accountId: params.accountId,
      memo: params.memo,
    })
    const result = await this.bolt11Adapter.executeSend(prepared.id)
    return {
      operationId: prepared.id,
      method: 'cashu:lightning',
      protocol: 'bolt11',
      state: result.state,
      data: result.data,
    }
  }

  private async sendViaBolt12(params: ModuleSendParams): Promise<ModuleSendResult> {
    const prepared = await this.bolt12Adapter.prepareSend({
      destination: params.destination,
      amount: params.amount,
      accountId: params.accountId,
      memo: params.memo,
    })
    const result = await this.bolt12Adapter.executeSend(prepared.id)
    return {
      operationId: prepared.id,
      method: 'cashu:lightning',
      protocol: 'bolt12',
      state: result.state,
      data: result.data,
    }
  }

  // ─── Query ───

  getPaymentAdapters(): PaymentMethodAdapter[] {
    return this.adapters
  }

  getCapabilities(): ModuleCapability[] {
    return [
      { id: 'bolt11', protocol: 'bolt11', operations: ['send', 'receive'] },
      { id: 'bolt12', protocol: 'bolt12', operations: ['send'] },
      { id: 'ecash', protocol: 'ecash', operations: ['send', 'receive'] },
    ]
  }

  async getBalance(): Promise<ModuleBalance> {
    const balances = await this.backend.getBalances()
    const accounts = Object.entries(balances).map(([mintUrl, sats]) => ({
      id: mintUrl,
      label: mintUrl,
      amount: sat(sats),
    }))
    return {
      moduleId: this.id,
      accounts,
      total: accounts.reduce((sum, a) => add(sum, a.amount), sat(0)),
    }
  }

  async recoverAccount(accountId: string): Promise<void> {
    await this.backend.restoreWallet(accountId)
  }

  // ─── Events ───

  on(event: string, handler: (...args: unknown[]) => void): () => void {
    if (!this.eventHandlers.has(event)) {
      this.eventHandlers.set(event, new Set())
    }
    this.eventHandlers.get(event)!.add(handler)
    return () => {
      this.eventHandlers.get(event)?.delete(handler)
    }
  }

  emit(event: string, ...args: unknown[]): void {
    const handlers = this.eventHandlers.get(event)
    if (handlers) {
      for (const handler of handlers) {
        handler(...args)
      }
    }
  }
}

// ─── Protocol detection (module 내부) ───

function isLightning(destination: string): boolean {
  const lower = destination.toLowerCase()
  return lower.startsWith('lnbc') || lower.startsWith('lntb') || lower.startsWith('lnbcrt')
}

function isBolt12Offer(destination: string): boolean {
  return destination.toLowerCase().startsWith('lno')
}
