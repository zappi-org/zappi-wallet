import { Transaction } from '@scure/btc-signer'
import { pubECDSA } from '@scure/btc-signer/utils.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js'
import { payoutFundingTarget } from './payout-script'
import { nip19 } from 'nostr-tools'
import {
  decidePayoutSweep,
  PAYOUT_MIN_OUTPUT_VALUE,
  payoutReceiveAmount,
  payoutSweepFee,
  payoutUpfrontAmount,
  type PayoutSweepInput,
} from '@/core/domain/swap-out'
import type { JsonValue } from '@/core/domain/json'
import {
  SwapOutAmountOutOfRangeError,
  SwapOutInvalidDestinationError,
  SwapOutOfferUnavailableError,
  SwapOutProviderRejectedError,
  SwapOutQuoteExpiredError,
  SwapOutProviderUnreachableError,
  SwapOutUnavailableError,
} from '@/core/errors/swap-out'
import type {
  SwapOutAdvance,
  SwapOutOffer,
  SwapOutProvider,
  SwapOutProgress,
  SwapOutQuote,
  SwapOutStartResult,
} from '@/core/ports/driven/swap-out-provider.port'
import type { SwapOutStage } from '@/core/domain/swap-out'
import type { PayoutChain, ChainOutspend, ChainOutput } from './chain-client'
import {
  offerIdOf,
  offerRange,
  selectPayoutOffers,
  fetchOffers,
  POW_TARGET_BITS,
  type PayoutOffer,
} from './offers'
import type { PayoutRelayClient } from './relay-client'
import { DEFAULT_PAYOUT_RELAYS } from './relay-client'
import type { PayoutNetwork } from './network'
import {
  parseProviderRef,
  parseQuoteOfferRef,
  parseSecrets,
  toJsonValue,
  PROVIDER_STATE_VERSION,
  type ProviderRefData,
  type SecretsData,
  type SweepRecord,
} from './provider-state'
import { requestPayout } from './payout-request'
import { buildSweepTx, estimateSweepVsize } from './sweep-tx'
import {
  bumpFloor,
  cappedFee,
  conflictTarget,
  escalationTarget,
  revealCap,
} from './sweep-fee'
import { validatePayoutResponse } from './validate-response'

const SECRET_LENGTH = 32
const BLOCK_INTERVAL_MS = 600_000
const QUOTE_TTL_MS = 60_000
const OFFER_CACHE_MS = 60_000
const OFFER_WAIT_MS = 6_000
const REQUEST_TIMEOUT_MS = 30_000
const SWEEP_TARGET_BLOCKS = 2
const FEE_BUMP_RATIO = 1.25

export interface ElectrumPayoutProviderOptions {
  network: PayoutNetwork
  relayClient: PayoutRelayClient
  chain: PayoutChain
  relays?: string[]
  appLimits: { minAmount: number; maxAmount: number }
  now?: () => number
  randomBytes?: (length: number) => Uint8Array
  quoteTtlMs?: number
  offerCacheMs?: number
  offerWaitMs?: number
  requestTimeoutMs?: number
  sweepTargetBlocks?: number
  powTargetBits?: number
}

function chooseFundingOutput(outputs: ChainOutput[], expectedAmount: number): ChainOutput | null {
  if (outputs.length === 0) return null
  const qualifying = outputs.filter((output) => output.value >= expectedAmount)
  const confirmed = qualifying
    .filter((output) => output.confirmedHeight !== null)
    .sort((a, b) => (a.confirmedHeight ?? 0) - (b.confirmedHeight ?? 0))
  if (confirmed.length > 0) return confirmed[0]
  if (qualifying.length > 0) return qualifying[0]
  return [...outputs].sort((a, b) => b.value - a.value)[0]
}

interface SweepBump {
  ref: ProviderRefData
  secrets: SecretsData
  lastSweep: SweepRecord
  funding: ChainOutput
  tip: number
  feeRate: number
  rateFee: number
  ourTxId: string | undefined
  cap: number
  fundingConfirmations: number
}

interface ParsedInput {
  txid: string
  index: number
  witness: Uint8Array[]
}

function parseInputs(hex: string): ParsedInput[] {
  const tx = Transaction.fromRaw(hexToBytes(hex), { allowUnknownOutputs: true })
  const inputs: ParsedInput[] = []
  for (let i = 0; i < tx.inputsLength; i++) {
    const input = tx.getInput(i)
    if (!input.txid) continue
    inputs.push({
      txid: bytesToHex(input.txid),
      index: input.index ?? 0,
      witness: [...(input.finalScriptWitness ?? [])],
    })
  }
  return inputs
}

function spendsFunding(hex: string, funding: ChainOutput): boolean {
  try {
    return parseInputs(hex).some(
      (input) => input.txid === funding.txid && input.index === funding.vout,
    )
  } catch {
    return false
  }
}

function progressOf(
  stage: SwapOutStage,
  tip: number,
  patch: Partial<SwapOutProgress> = {},
): SwapOutProgress {
  return { stage, currentHeight: tip, ...patch }
}

export class ElectrumPayoutProvider implements SwapOutProvider {
  readonly id = 'electrum'

  private readonly network: PayoutNetwork
  private readonly relayClient: PayoutRelayClient
  private readonly chain: PayoutChain
  private readonly relays: string[]
  private readonly appLimits: { minAmount: number; maxAmount: number }
  private readonly now: () => number
  private readonly randomBytes: (length: number) => Uint8Array
  private readonly quoteTtlMs: number
  private readonly offerCacheMs: number
  private readonly offerWaitMs: number
  private readonly requestTimeoutMs: number
  private readonly sweepTargetBlocks: number
  private readonly powTargetBits: number

  private cachedOffers: { fetchedAt: number; offers: PayoutOffer[] } | null = null

  private offerLimitsInput(): { appMinAmount: number; appMaxAmount: number } {
    return { appMinAmount: this.appLimits.minAmount, appMaxAmount: this.appLimits.maxAmount }
  }

  constructor(options: ElectrumPayoutProviderOptions) {
    this.network = options.network
    this.relayClient = options.relayClient
    this.chain = options.chain
    this.relays = options.relays ?? DEFAULT_PAYOUT_RELAYS
    this.appLimits = options.appLimits
    this.now = options.now ?? (() => Date.now())
    this.randomBytes =
      options.randomBytes ?? ((length) => crypto.getRandomValues(new Uint8Array(length)))
    this.quoteTtlMs = options.quoteTtlMs ?? QUOTE_TTL_MS
    this.offerCacheMs = options.offerCacheMs ?? OFFER_CACHE_MS
    this.offerWaitMs = options.offerWaitMs ?? OFFER_WAIT_MS
    this.requestTimeoutMs = options.requestTimeoutMs ?? REQUEST_TIMEOUT_MS
    this.sweepTargetBlocks = options.sweepTargetBlocks ?? SWEEP_TARGET_BLOCKS
    this.powTargetBits = options.powTargetBits ?? POW_TARGET_BITS
  }

  private nowMs(): number {
    return this.now()
  }

  private nowSeconds(): number {
    return Math.floor(this.now() / 1000)
  }

  private destinationVsize(destination: string): number {
    try {
      return estimateSweepVsize(destination, this.network)
    } catch {
      throw new SwapOutInvalidDestinationError('destination is not valid for this network')
    }
  }

  private async offers(refresh = false): Promise<PayoutOffer[]> {
    const fetchedAt = this.nowMs()
    if (
      !refresh &&
      this.cachedOffers &&
      fetchedAt - this.cachedOffers.fetchedAt < this.offerCacheMs
    ) {
      return this.cachedOffers.offers
    }
    const offers = await fetchOffers(this.relayClient, {
      network: this.network,
      relays: this.relays,
      now: this.nowSeconds(),
      maxWaitMs: this.offerWaitMs,
      powTarget: this.powTargetBits,
    })
    if (refresh && offers.length === 0 && this.cachedOffers !== null && this.cachedOffers.offers.length > 0) {
      return this.cachedOffers.offers
    }
    this.cachedOffers = { fetchedAt, offers }
    return offers
  }

  async listOffers(): Promise<SwapOutOffer[]> {
    const offers = await this.offers()
    if (offers.length === 0) return []
    const limits = this.offerLimitsInput()
    const feeRate = await this.chain.feeRate(this.sweepTargetBlocks)
    const payoutFeeEstimate = payoutSweepFee(feeRate)
    return selectPayoutOffers(offers, limits, feeRate)
      .map((offer) => ({
        offerId: offerIdOf(offer),
        identifier: nip19.npubEncode(offer.pubkey),
        feePercent: offer.feePercent,
        networkFee: offer.networkFee,
        payoutFeeRate: feeRate,
        payoutFeeEstimate,
        ...offerRange(offer, limits),
        seenAt: offer.createdAt * 1000,
      }))
      .sort(
        (a, b) =>
          a.feePercent - b.feePercent ||
          a.networkFee - b.networkFee ||
          a.identifier.localeCompare(b.identifier),
      )
  }

  private async findOffer(offerId: string): Promise<{ offer: PayoutOffer; feeRate: number } | null> {
    const limits = this.offerLimitsInput()
    const feeRate = await this.chain.feeRate(this.sweepTargetBlocks)
    const pick = (offers: PayoutOffer[]) =>
      selectPayoutOffers(offers, limits, feeRate).find(
        (offer) => offerIdOf(offer) === offerId,
      ) ?? null
    const cached = pick(await this.offers())
    if (cached) return { offer: cached, feeRate }
    const refreshed = pick(await this.offers(true))
    return refreshed ? { offer: refreshed, feeRate } : null
  }

  async quote(params: {
    offerId: string
    sendAmount: number
    destination: string
  }): Promise<SwapOutQuote> {
    const { offerId, sendAmount, destination } = params
    const sweepVsize = this.destinationVsize(destination)
    if ((await this.offers()).length === 0) {
      throw new SwapOutUnavailableError('no payout provider is available')
    }
    const found = await this.findOffer(offerId)
    if (!found) {
      throw new SwapOutOfferUnavailableError(
        'the chosen payout provider is no longer available',
      )
    }
    const { offer, feeRate } = found
    const { minAmount, maxAmount } = offerRange(offer, this.offerLimitsInput())
    const sweepFee = payoutSweepFee(feeRate, sweepVsize)
    const grossOnchain = payoutReceiveAmount({
      sendAmount,
      feePercent: offer.feePercent,
      networkFee: offer.networkFee,
    })
    const receiveAmount = grossOnchain - sweepFee
    if (
      sendAmount < minAmount ||
      sendAmount > maxAmount ||
      receiveAmount < PAYOUT_MIN_OUTPUT_VALUE
    ) {
      throw new SwapOutAmountOutOfRangeError(
        'amount is outside the supported payout range',
        minAmount,
        maxAmount,
      )
    }
    return {
      providerId: this.id,
      offerId,
      identifier: nip19.npubEncode(offer.pubkey),
      destination,
      sendAmount,
      receiveAmount,
      serviceFee: sendAmount - grossOnchain - offer.networkFee,
      networkFee: offer.networkFee,
      sweepFee,
      limits: { minAmount, maxAmount },
      estimatedMinutes: this.network === 'regtest' ? 1 : 30,
      offerRef: toJsonValue({
        pubkey: offer.pubkey,
        feePercent: offer.feePercent,
        networkFee: offer.networkFee,
        relays: offer.relays,
        feeRate,
        sweepVsize,
      }),
      expiresAt: this.nowMs() + this.quoteTtlMs,
    }
  }

  async start(params: { quote: SwapOutQuote }): Promise<SwapOutStartResult> {
    const { quote } = params
    if (quote.expiresAt < this.nowMs()) {
      throw new SwapOutQuoteExpiredError('payout quote has expired')
    }
    this.destinationVsize(quote.destination)
    const offer = parseQuoteOfferRef(quote.offerRef)

    const secret = this.randomBytes(SECRET_LENGTH)
    const claimKey = this.drawClaimKey()
    const paymentHash = bytesToHex(sha256(secret))
    const claimPubkey = bytesToHex(pubECDSA(claimKey))
    const expectedOnchainAmount = payoutReceiveAmount({
      sendAmount: quote.sendAmount,
      feePercent: offer.feePercent,
      networkFee: offer.networkFee,
    })

    try {
      const tip = await this.chain.tipHeight().catch((error: unknown) => {
        throw new SwapOutProviderUnreachableError('chain tip unavailable', error)
      })
      const response = await requestPayout({
        client: this.relayClient,
        offer: { pubkey: offer.pubkey, relays: offer.relays },
        relays: this.relays,
        invoiceAmount: quote.sendAmount,
        paymentHash,
        claimPubkey,
        timeoutMs: this.requestTimeoutMs,
        now: this.nowSeconds(),
      })
      const validated = validatePayoutResponse(response, {
        paymentHash,
        claimPubkey,
        invoiceAmount: quote.sendAmount,
        expectedOnchainAmount,
        maxUpfrontAmount: payoutUpfrontAmount(offer.networkFee),
        feeRateSatPerVb: offer.feeRate,
        currentHeight: tip,
        now: this.nowSeconds(),
        network: this.network,
      })
      if (!validated.ok) {
        throw new SwapOutProviderRejectedError(validated.error)
      }
      const payout = validated.value
      const paymentRequests = [
        ...(payout.upfrontRequest ? [payout.upfrontRequest] : []),
        payout.mainRequest,
      ]
      const providerRef: ProviderRefData = {
        v: PROVIDER_STATE_VERSION,
        network: this.network,
        serverPubkey: offer.pubkey,
        serverId: payout.serverId,
        destination: quote.destination,
        lockupAddress: payout.lockupAddress,
        redeemScriptHex: payout.redeemScriptHex,
        locktime: payout.locktime,
        onchainAmount: payout.onchainAmount,
        paymentHash,
        sweepVsize: offer.sweepVsize,
        maxSweepFee: Math.floor(payout.onchainAmount / 10),
      }
      const secrets: SecretsData = {
        v: PROVIDER_STATE_VERSION,
        secret: bytesToHex(secret),
        claimKey: bytesToHex(claimKey),
        sweeps: [],
      }
      return {
        providerRef: toJsonValue(providerRef),
        secrets: JSON.stringify(secrets),
        paymentRequests: paymentRequests.map((request) => ({
          request: request.request,
          amount: request.amount,
        })),
        sendAmount: quote.sendAmount,
        receiveAmount: payout.onchainAmount - quote.sweepFee,
        deadline: {
          blockHeight: payout.locktime,
          estimatedAt: this.nowMs() + (payout.locktime - tip) * BLOCK_INTERVAL_MS,
        },
        fundingTarget: payoutFundingTarget(hexToBytes(payout.redeemScriptHex)),
      }
    } catch (error) {
      if (
        error instanceof SwapOutProviderRejectedError ||
        error instanceof SwapOutProviderUnreachableError
      ) {
        throw error
      }
      const message = error instanceof Error ? error.message : 'payout provider failed'
      throw new SwapOutProviderRejectedError(message, error)
    }
  }

  private drawClaimKey(): Uint8Array {
    for (let attempt = 0; attempt < 16; attempt++) {
      const candidate = this.randomBytes(SECRET_LENGTH)
      try {
        pubECDSA(candidate)
        return candidate
      } catch {
        continue
      }
    }
    throw new SwapOutProviderRejectedError('could not draw a claim key')
  }

  private async spenderRevealsPaymentHash(
    spenderTxId: string,
    funding: ChainOutput,
    paymentHash: string,
  ): Promise<boolean> {
    let hex: string
    try {
      hex = await this.chain.txHex(spenderTxId)
    } catch {
      return false
    }
    let inputs: ParsedInput[]
    try {
      inputs = parseInputs(hex)
    } catch {
      return false
    }
    const input = inputs.find(
      (candidate) => candidate.txid === funding.txid && candidate.index === funding.vout,
    )
    if (!input) return false
    return input.witness.some(
      (item) => item.length === 32 && bytesToHex(sha256(item)) === paymentHash,
    )
  }

  private readonly observedFunding = new Map<string, { tip: number; funding: ChainOutput | null }>()

  private async fundingState(ref: ProviderRefData): Promise<{
    tip: number
    funding: ChainOutput | null
    outspend: ChainOutspend | null
  }> {
    const tip = await this.chain.tipHeight()
    const outputs = await this.chain.findOutputs(ref.lockupAddress)
    const funding = chooseFundingOutput(outputs, ref.onchainAmount)
    this.observedFunding.set(ref.lockupAddress, { tip, funding })
    if (!funding) return { tip, funding: null, outspend: null }
    return { tip, funding, outspend: await this.chain.outspend(funding.txid, funding.vout) }
  }

  private async observeSpend(
    ref: ProviderRefData,
    ownSweepTxids: string[],
  ): Promise<{
    tip: number
    funding: ChainOutput | null
    outspend: ChainOutspend | null
    spend: PayoutSweepInput['spend']
    spenderTxId: string | undefined
  }> {
    const { tip, funding, outspend } = await this.fundingState(ref)
    let spend: PayoutSweepInput['spend'] = null
    let spenderTxId: string | undefined
    if (outspend?.spent && outspend.txid) {
      spenderTxId = outspend.txid
      const byUs =
        ownSweepTxids.includes(outspend.txid) ||
        (funding
          ? await this.spenderRevealsPaymentHash(outspend.txid, funding, ref.paymentHash)
          : false)
      spend = { byUs, confirmed: outspend.confirmedHeight !== null }
    }
    return { tip, funding, outspend, spend, spenderTxId }
  }

  private buildSweep(
    ref: ProviderRefData,
    secrets: SecretsData,
    funding: ChainOutput,
    fee: number,
    maxFee: number,
    feeRate: number,
    tip: number,
    fundingConfirmations: number,
    replaces?: string,
  ): SweepRecord {
    const built = buildSweepTx({
      fundingTxId: funding.txid,
      fundingVout: funding.vout,
      fundingValue: funding.value,
      script: hexToBytes(ref.redeemScriptHex),
      secret: hexToBytes(secrets.secret),
      claimSecretKey: hexToBytes(secrets.claimKey),
      destination: ref.destination,
      fee,
      maxFee,
      fundingConfirmations,
      network: ref.network,
    })
    return {
      txid: built.txid,
      hex: built.hex,
      fee,
      feeRate,
      createdAtHeight: tip,
      ...(replaces ? { replaces } : {}),
    }
  }

  private preparedAdvance(
    tip: number,
    secrets: SecretsData,
    sweep: SweepRecord,
  ): SwapOutAdvance {
    return {
      progress: progressOf('sweeping', tip, { payoutTxId: sweep.txid }),
      prepared: {
        secrets: JSON.stringify({ ...secrets, sweeps: [...secrets.sweeps, sweep] }),
        payoutTxId: sweep.txid,
      },
    }
  }

  private async resumeCompleted(lastSweep: SweepRecord | undefined): Promise<SwapOutAdvance> {
    const tip = await this.chain.tipHeight()
    const confirmations = lastSweep ? await this.chain.txConfirmations(lastSweep.txid) : null
    return {
      progress: progressOf('completed', tip, {
        payoutTxId: lastSweep?.txid,
        confirmations: confirmations ?? undefined,
      }),
    }
  }

  private sweepFresh(input: {
    ref: ProviderRefData
    secrets: SecretsData
    lastSweep: SweepRecord | undefined
    funding: ChainOutput | null
    tip: number
    feeRate: number
    rateFee: number
    published: boolean
  }): SwapOutAdvance {
    const { ref, secrets, lastSweep, funding, tip, feeRate, rateFee, published } = input
    if (!funding || funding.confirmedHeight === null) {
      return { progress: progressOf('funded', tip) }
    }
    if (lastSweep && !published && spendsFunding(lastSweep.hex, funding)) {
      return {
        progress: progressOf('sweeping', tip, { payoutTxId: lastSweep.txid }),
        prepared: { secrets: JSON.stringify(secrets), payoutTxId: lastSweep.txid },
      }
    }
    if (rateFee > ref.maxSweepFee) {
      return { progress: progressOf('funded', tip, { failureReason: 'fee_too_high' }) }
    }
    const sweep = this.buildSweep(
      ref,
      secrets,
      funding,
      rateFee,
      ref.maxSweepFee,
      feeRate,
      tip,
      tip - funding.confirmedHeight + 1,
    )
    return this.preparedAdvance(tip, secrets, sweep)
  }

  private sweepAfterReveal(bump: SweepBump): SwapOutAdvance {
    const { ref, secrets, lastSweep, funding, tip, feeRate, rateFee } = bump
    const { ourTxId, cap, fundingConfirmations } = bump
    const minimum = bumpFloor(lastSweep.fee, ref.sweepVsize)
    const fee = cappedFee(Math.max(rateFee, minimum), cap)
    if (fee < minimum) {
      return { progress: progressOf('sweeping', tip, { payoutTxId: ourTxId }) }
    }
    const sweep = this.buildSweep(
      ref,
      secrets,
      funding,
      fee,
      cap,
      feeRate,
      tip,
      fundingConfirmations,
    )
    return this.preparedAdvance(tip, secrets, sweep)
  }

  private async bumpConflict(bump: SweepBump, spenderTxId: string): Promise<SwapOutAdvance> {
    const { ref, secrets, lastSweep, funding, tip, feeRate, rateFee } = bump
    const { ourTxId, cap, fundingConfirmations } = bump
    let conflict: { fee: number; vsize: number }
    try {
      conflict = await this.chain.txFee(spenderTxId)
    } catch {
      return { progress: progressOf('sweeping', tip, { payoutTxId: ourTxId }) }
    }
    const minimum = bumpFloor(lastSweep.fee, ref.sweepVsize)
    const target = conflictTarget(rateFee, conflict.fee, conflict.vsize, ref.sweepVsize)
    if (lastSweep.replaces === spenderTxId && lastSweep.fee >= target) {
      return { progress: progressOf('sweeping', tip, { payoutTxId: ourTxId }) }
    }
    const fee = cappedFee(target, cap)
    if (fee < minimum) {
      return { progress: progressOf('sweeping', tip, { payoutTxId: ourTxId }) }
    }
    if (fee * conflict.vsize <= conflict.fee * ref.sweepVsize) {
      return { progress: progressOf('sweeping', tip, { payoutTxId: ourTxId }) }
    }
    const sweep = this.buildSweep(
      ref,
      secrets,
      funding,
      fee,
      cap,
      feeRate,
      tip,
      fundingConfirmations,
      spenderTxId,
    )
    return this.preparedAdvance(tip, secrets, sweep)
  }

  private escalate(bump: SweepBump): SwapOutAdvance {
    const { ref, secrets, lastSweep, funding, tip, feeRate, rateFee } = bump
    const { ourTxId, cap, fundingConfirmations } = bump
    const newBlock = tip > lastSweep.createdAtHeight
    const escalating = ref.locktime - tip <= 10 && newBlock
    const risen = feeRate >= FEE_BUMP_RATIO * lastSweep.feeRate && newBlock
    if (!escalating && !risen) {
      return { progress: progressOf('sweeping', tip, { payoutTxId: ourTxId }) }
    }
    const minimum = bumpFloor(lastSweep.fee, ref.sweepVsize)
    const target = escalationTarget(rateFee, lastSweep.fee, minimum)
    const fee = cappedFee(target, cap)
    if (fee < minimum) {
      return { progress: progressOf('sweeping', tip, { payoutTxId: ourTxId }) }
    }
    const sweep = this.buildSweep(
      ref,
      secrets,
      funding,
      fee,
      cap,
      feeRate,
      tip,
      fundingConfirmations,
    )
    return this.preparedAdvance(tip, secrets, sweep)
  }

  /** Adds the fee of the sweep the progress points at, matched by txid so a foreign spend is never priced. */
  private withSweepFee(progress: SwapOutProgress, secrets: SecretsData): SwapOutProgress {
    if (progress.payoutTxId === undefined) return progress
    const sweep = secrets.sweeps.find((candidate) => candidate.txid === progress.payoutTxId)
    return sweep ? { ...progress, sweepFee: sweep.fee } : progress
  }

  /** Adds what this poll saw of the provider's lockup, so the UI can show its txid and confirmations. */
  private withLockup(progress: SwapOutProgress, ref: ProviderRefData): SwapOutProgress {
    const seen = this.observedFunding.get(ref.lockupAddress)
    this.observedFunding.delete(ref.lockupAddress)
    if (!seen?.funding) return progress
    const { funding, tip } = seen
    return {
      ...progress,
      fundingTxId: funding.txid,
      fundingConfirmations:
        funding.confirmedHeight === null ? 0 : Math.max(1, tip - funding.confirmedHeight + 1),
    }
  }

  async resume(params: {
    providerRef: JsonValue
    secrets: string
    stage: SwapOutStage
    published: boolean
  }): Promise<SwapOutAdvance> {
    const advance = await this.resumeCore(params)
    const ref = parseProviderRef(params.providerRef)
    const secrets = parseSecrets(advance.prepared?.secrets ?? params.secrets)
    const progress = this.withSweepFee(this.withLockup(advance.progress, ref), secrets)
    return { ...advance, progress }
  }

  private async resumeCore(params: {
    providerRef: JsonValue
    secrets: string
    stage: SwapOutStage
    published: boolean
  }): Promise<SwapOutAdvance> {
    const ref = parseProviderRef(params.providerRef)
    const secrets = parseSecrets(params.secrets)
    const lastSweep = secrets.sweeps[secrets.sweeps.length - 1]

    if (params.stage === 'completed') {
      return this.resumeCompleted(lastSweep)
    }

    const { tip, funding, spend, spenderTxId } = await this.observeSpend(
      ref,
      secrets.sweeps.map((sweep) => sweep.txid),
    )

    const revealed = params.published || (spend?.byUs ?? false)
    const decision = decidePayoutSweep({
      expectedAmount: ref.onchainAmount,
      locktime: ref.locktime,
      currentHeight: tip,
      output: funding
        ? { value: funding.value, confirmedHeight: funding.confirmedHeight }
        : null,
      spend,
      secretRevealed: revealed,
    })

    if (decision.action === 'done') {
      const confirmations = spenderTxId
        ? await this.chain.txConfirmations(spenderTxId)
        : null
      return {
        progress: progressOf('completed', tip, {
          payoutTxId: spenderTxId,
          confirmations: confirmations ?? undefined,
        }),
      }
    }
    if (decision.action === 'refuse') {
      if (decision.reason === 'spent_by_provider') {
        return { progress: progressOf('refunded', tip, { failureReason: 'spent_by_provider' }) }
      }
      if (decision.reason === 'expired') {
        return { progress: progressOf('aborted', tip, { failureReason: 'expired' }) }
      }
      return { progress: progressOf('funded', tip, { failureReason: decision.reason }) }
    }
    if (decision.action === 'wait') {
      if (decision.reason === 'not_funded') return { progress: progressOf('paying', tip) }
      return { progress: progressOf('funded', tip) }
    }

    const feeRate = await this.chain.feeRate(this.sweepTargetBlocks)
    const rateFee = payoutSweepFee(feeRate, ref.sweepVsize)

    if (decision.action === 'sweep') {
      return this.sweepFresh({
        ref,
        secrets,
        lastSweep,
        funding,
        tip,
        feeRate,
        rateFee,
        published: params.published,
      })
    }

    const ourTxId = spend?.byUs ? spenderTxId : lastSweep?.txid
    if (!funding || !lastSweep) {
      return { progress: progressOf('sweeping', tip, { payoutTxId: ourTxId }) }
    }
    const bump: SweepBump = {
      ref,
      secrets,
      lastSweep,
      funding,
      tip,
      feeRate,
      rateFee,
      ourTxId,
      cap: revealCap(funding.value),
      fundingConfirmations:
        funding.confirmedHeight === null ? 1 : tip - funding.confirmedHeight + 1,
    }
    if (spend === null && !spendsFunding(lastSweep.hex, funding)) {
      return this.sweepAfterReveal(bump)
    }
    if (spend && !spend.byUs && !spend.confirmed && spenderTxId) {
      return this.bumpConflict(bump, spenderTxId)
    }
    if (spend?.confirmed) {
      return { progress: progressOf('sweeping', tip, { payoutTxId: ourTxId }) }
    }
    return this.escalate(bump)
  }

  async publish(params: { providerRef: JsonValue; secrets: string }): Promise<SwapOutProgress> {
    parseProviderRef(params.providerRef)
    const secrets = parseSecrets(params.secrets)
    const lastSweep = secrets.sweeps[secrets.sweeps.length - 1]
    if (!lastSweep) throw new Error('payout has no signed sweep to publish')
    await this.chain.broadcast(lastSweep.hex)
    return { stage: 'sweeping', payoutTxId: lastSweep.txid, sweepFee: lastSweep.fee }
  }

  async status(params: {
    providerRef: JsonValue
    stage: SwapOutStage
    published: boolean
  }): Promise<SwapOutProgress> {
    const progress = await this.statusCore(params)
    return this.withLockup(progress, parseProviderRef(params.providerRef))
  }

  private async statusCore(params: {
    providerRef: JsonValue
    stage: SwapOutStage
    published: boolean
  }): Promise<SwapOutProgress> {
    const ref = parseProviderRef(params.providerRef)
    const { tip, funding, outspend, spend } = await this.observeSpend(ref, [])
    const revealed = params.published || (spend?.byUs ?? false)
    const decision = decidePayoutSweep({
      expectedAmount: ref.onchainAmount,
      locktime: ref.locktime,
      currentHeight: tip,
      output: funding
        ? { value: funding.value, confirmedHeight: funding.confirmedHeight }
        : null,
      spend,
      secretRevealed: revealed,
    })
    if (decision.action === 'done') {
      const confirmations = spend?.byUs ? await this.chain.txConfirmations(outspend?.txid ?? '') : null
      return progressOf('completed', tip, {
        payoutTxId: spend?.byUs ? outspend?.txid : undefined,
        confirmations: confirmations ?? undefined,
      })
    }
    if (decision.action === 'refuse') {
      if (decision.reason === 'spent_by_provider') {
        if (spend?.confirmed) return progressOf('refunded', tip, { failureReason: 'spent_by_provider' })
        return progressOf('funded', tip, { failureReason: 'spent_by_provider' })
      }
      if (decision.reason === 'expired') {
        return progressOf('aborted', tip, { failureReason: 'expired' })
      }
      return progressOf('funded', tip, { failureReason: decision.reason })
    }
    if (decision.action === 'wait') {
      if (decision.reason === 'not_funded') return progressOf('paying', tip)
      return progressOf('funded', tip)
    }
    if (decision.action === 'sweep') {
      return progressOf('funded', tip)
    }
    return progressOf('sweeping', tip)
  }
}
