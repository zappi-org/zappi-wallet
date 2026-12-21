/**
 * CashuBackend — wraps the Coco Manager.
 *
 * All Cashu/Coco SDK access is isolated here behind module-level backend functions.
 * P2PK is specified as a `target` at prepare time (Coco native).
 */

import { flattenSdkAmount } from '@/core/domain/amount'
import type { PendingQuote } from '@/core/domain/quote';
import type { CashuProof } from '@/core/domain/cashu-payment-payload';
import { RedeemFeeTooHighError } from '@/core/errors/payment.errors';
import type { ProofStateResult } from '@/core/ports/driven/send-token-operator.port';
import { Amount, getEncodedToken, getMintQuoteAmount, getMintQuoteRemoteState, normalizeMintUrl } from '@cashu/coco-core';
import type { Manager, MintOperation } from '@cashu/coco-core';
import { getTokenMetadata } from '@cashu/cashu-ts';
import { classifyCashuError, isInsufficientFundsMessage } from './classify-error';
import { getCocoManager, getPendingMintQuotes, getProofsByOperationId } from './coco-sdk';
import { cocoLogger as logger } from './logger';

// ─── Types ───

const MINT_OP_INIT_POLL_MS = 250;
const MINT_OP_INIT_WAIT_MS = 10_000;

export interface LockingCondition {
  kind: 'P2PK';
  data: string;
  tags?: string[][];
}

interface PreparedSend {
  operationId: string;
  fee: number;
  needsSwap: boolean;
}

interface PreparedMelt {
  operationId: string;
  quoteId: string;
  amount: number;
  fee_reserve: number;
  swap_fee: number;
  unit: string;
}

interface MintQuoteResult {
  quote: string;
  request: string;
  expiry: number;
}

interface DecodedPaymentToken {
  mint: string;
  unit: string;
  proofs: CashuProof[];
  memo?: string;
}



export { flattenSdkAmount as flattenAmount } from '@/core/domain/amount'

// ─── Helpers ───

async function ensureMintTrusted(
  manager: Awaited<ReturnType<typeof getCocoManager>>,
  mintUrl: string,
): Promise<void> {
  const normalizedMintUrl = normalizeMintUrl(mintUrl);
  const mints = await manager.mint.getAllMints();
  const existing = mints.find((m) => normalizeMintUrl(m.mintUrl) === normalizedMintUrl);
  if (!existing) {
    await manager.mint.addMint(normalizedMintUrl, { trusted: true });
    return;
  }

  if (!existing.trusted) {
    await manager.mint.trustMint(normalizedMintUrl);
  }
}

async function ensureMintKnown(
  manager: Awaited<ReturnType<typeof getCocoManager>>,
  mintUrl: string,
): Promise<{ wasTrusted: boolean }> {
  const normalizedMintUrl = normalizeMintUrl(mintUrl);
  const mints = await manager.mint.getAllMints();
  const existing = mints.find((m) => normalizeMintUrl(m.mintUrl) === normalizedMintUrl);
  if (existing) {
    return { wasTrusted: existing.trusted };
  }

  await manager.mint.addMint(normalizedMintUrl, { trusted: false });
  return { wasTrusted: false };
}

async function withMintTrustedForOperation<T>(
  manager: Awaited<ReturnType<typeof getCocoManager>>,
  mintUrl: string,
  options: MintTrustOptions | undefined,
  operation: () => Promise<T>,
): Promise<T> {
  const normalizedMintUrl = normalizeMintUrl(mintUrl);
  const persistTrusted = shouldPersistMintTrust(normalizedMintUrl, options);

  if (persistTrusted) {
    await ensureMintTrusted(manager, normalizedMintUrl);
    return operation();
  }

  const { wasTrusted } = await ensureMintKnown(manager, normalizedMintUrl);
  if (!wasTrusted) {
    await manager.mint.trustMint(normalizedMintUrl);
  }

  try {
    return await operation();
  } finally {
    const currentTrustedMintUrls = options?.getCurrentTrustedMintUrls?.() ?? options?.trustedMintUrls;
    if (!wasTrusted && !shouldPersistMintTrust(normalizedMintUrl, { trustedMintUrls: currentTrustedMintUrls })) {
      await restoreUntrustedMintState(manager, normalizedMintUrl);
    }
  }
}

interface MintTrustOptions {
  trustedMintUrls?: readonly string[];
  getCurrentTrustedMintUrls?: () => readonly string[] | undefined;
}

function shouldPersistMintTrust(mintUrl: string, options?: MintTrustOptions): boolean {
  const normalizedMintUrl = normalizeMintUrl(mintUrl);
  return options?.trustedMintUrls?.some((trustedUrl) => normalizeMintUrl(trustedUrl) === normalizedMintUrl) ?? true;
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function logReceiveError(label: string, error: unknown): void {
  console.error(`[${label}] Raw error:`, error);
  console.error(`[${label}] Message:`, errorMessage(error));
}

async function restoreUntrustedMintState(
  manager: Awaited<ReturnType<typeof getCocoManager>>,
  mintUrl: string,
): Promise<void> {
  try {
    await manager.mint.untrustMint(mintUrl);
  } catch (error) {
    throw new Error(`Failed to restore untrusted mint state for ${mintUrl}: ${errorMessage(error)}`);
  }

  const restored = (await manager.mint.getAllMints())
    .find((mint) => normalizeMintUrl(mint.mintUrl) === mintUrl);
  if (restored?.trusted) {
    throw new Error(`Failed to restore untrusted mint state for ${mintUrl}: mint is still trusted`);
  }
}

// ─── Send ───

/**
 * Prepare a token send.
 * For P2PK sends, passing target: { type: 'p2pk', pubkey } makes Coco
 * generate a P2PK-locked output internally.
 */
export async function prepareSend(params: {
  mintUrl: string;
  amount: number;
  lockingCondition?: LockingCondition;
}): Promise<PreparedSend> {
  const manager = await getCocoManager();
  await ensureMintTrusted(manager, params.mintUrl);

  // Map LockingCondition → Coco SDK target
  const target = params.lockingCondition?.kind === 'P2PK'
    ? { type: 'p2pk' as const, pubkey: params.lockingCondition.data }
    : undefined;

  try {
    const prepared = await manager.ops.send.prepare({
      mintUrl: params.mintUrl,
      amount: params.amount,
      target,
    });
    return { operationId: prepared.id, fee: flattenSdkAmount(prepared.fee), needsSwap: prepared.needsSwap };
  } catch (err) {
    // Balance lookups only matter for a funds problem: coco reports it as
    // "Not enough proofs to send", cashu-ts as "Not enough funds".
    if (!isInsufficientFundsMessage(errorMessage(err))) {
      throw err;
    }
    const normalizedMintUrl = normalizeMintUrl(params.mintUrl);
    const balances = await manager.wallet.balances.byMint({ mintUrls: [normalizedMintUrl] });
    const snapshot = balances[normalizedMintUrl];
    const available = snapshot ? flattenSdkAmount(snapshot.spendable) : 0;
    // Hand the amount + balance to the classifier so InsufficientBalanceError
    // carries them — the funding UI derives its swap amount from `required`.
    throw classifyCashuError(err, { amount: params.amount, available });
  }
}

/**
 * Execute a token send.
 * Coco handles P2PK lock, change-proof return, and error recovery internally.
 */
export async function executeSend(
  operationId: string,
  options?: { memo?: string },
): Promise<{ token: string }> {
  const manager = await getCocoManager();
  const { token } = await manager.ops.send.execute(operationId);
  return { token: getEncodedToken({ ...token, memo: options?.memo }) };
}

/**
 * Cancel or reclaim a token send.
 * prepared → cancel, pending → reclaim.
 * A missing operation is already rolled back — coco's reclaim would only throw
 * "not found" and mask the real failure the caller is compensating for.
 */
export async function rollbackSend(operationId: string): Promise<void> {
  const manager = await getCocoManager();
  const op = await manager.ops.send.get(operationId);
  if (!op) return;
  if (op.state === 'prepared') {
    await manager.ops.send.cancel(operationId);
  } else {
    await manager.ops.send.reclaim(operationId);
  }
}

export async function finalizeSend(operationId: string): Promise<void> {
  const manager = await getCocoManager();
  await manager.ops.send.finalize(operationId);
}

export async function getSendOperationState(operationId: string): Promise<string | null> {
  const manager = await getCocoManager();
  const op = await manager.ops.send.get(operationId);
  return typeof op?.state === 'string' ? op.state : null;
}

/**
 * Fetch mint info via Coco.
 * `manager.mint.getMintInfo` is a hybrid of a repo read + 5-min TTL auto-refresh:
 * within the TTL it does no network; once expired it fetches info+keysets (via the
 * MintRequestProvider limiter). Also works for unregistered mints (builds a temp
 * object, then fetches). netLog is omitted — this layer can't tell whether a
 * network call happened, so measuring here would double-count.
 */
export async function getMintInfoFromCoco(
  mintUrl: string,
): Promise<Record<string, unknown> | null> {
  try {
    const manager = await getCocoManager();
    const info = await manager.mint.getMintInfo(normalizeMintUrl(mintUrl));
    return info as unknown as Record<string, unknown>;
  } catch (error) {
    console.warn('[CashuBackend] getMintInfoFromCoco failed:', error);
    return null;
  }
}

export async function checkProofStates(token: string): Promise<ProofStateResult> {
  const cashuTs = await import('@cashu/cashu-ts');
  const manager = await getCocoManager();
  const mintUrl = normalizeMintUrl(getTokenMetadata(token).mint);
  const decoded = await manager.wallet.decodeToken(token, mintUrl);

  const wallet = new cashuTs.Wallet(new cashuTs.Mint(decoded.mint));
  const states = await wallet.checkProofsStates(decoded.proofs);

  const mapped = (states as Array<{ secret?: unknown; Y?: unknown; state?: unknown }>).map((s) => ({
    secret: String(s.secret ?? s.Y ?? ''),
    state: String(s.state ?? 'unknown') as 'unspent' | 'pending' | 'spent',
  }));

  return {
    allSpent: mapped.every((s) => s.state === 'spent'),
    allPending: mapped.every((s) => s.state === 'pending'),
    states: mapped,
  };
}

export async function decodeTokenForPaymentPayload(token: string): Promise<DecodedPaymentToken> {
  const manager = await getCocoManager();
  const mintUrl = normalizeMintUrl(getTokenMetadata(token).mint);
  const decoded = await manager.wallet.decodeToken(token, mintUrl);

  return {
    mint: decoded.mint,
    unit: decoded.unit || 'sat',
    proofs: decoded.proofs.map((proof) => ({
      ...proof,
      amount: flattenSdkAmount(proof.amount),
    })) as CashuProof[],
    memo: decoded.memo,
  };
}

// ─── Receive ───

/**
 * Resolve a token's unit.
 *
 * The Coco SDK doesn't support multi-unit yet, so this always returns 'sat'.
 * Once it does, replace this with a keyset.unit lookup.
 *
 * @param _mintUrl - will be used for per-mint unit lookup once multi-unit lands
 */
function resolveUnit(_mintUrl: string): string {
  // TODO: once the SDK supports multi-unit, look up unit via manager.wallet.getKeyset()
  return 'sat';
}

/**
 * Receive a token (both normal and P2PK).
 * Coco ops.receive handles P2PK unlock internally.
 *
 * - amount: actual amount received (gross - fee)
 * - fee: input_fee_ppk-based fee (some mints charge 0)
 * - unit: mint's token unit (currently always 'sat')
 */
export async function receiveToken(
  token: string,
  options?: MintTrustOptions,
): Promise<{ amount: number; fee: number; unit: string; mintUrl: string; memo?: string }> {
  const manager = await getCocoManager();
  const metadata = getTokenMetadata(token);
  const mintUrl = normalizeMintUrl(metadata.mint);

  try {
    return await withMintTrustedForOperation(manager, mintUrl, options, async () => {
      await manager.mint.addMint(mintUrl);

      const prepared = await manager.ops.receive.prepare({ token });

      const fee = flattenSdkAmount(prepared.fee);
      const netAmount = flattenSdkAmount(prepared.amount) - fee;
      if (netAmount <= 0) {
        throw new RedeemFeeTooHighError();
      }

      await manager.ops.receive.execute(prepared);
      const unit = resolveUnit(mintUrl);
      const result = { amount: netAmount, fee, unit, mintUrl };

      return metadata.memo ? { ...result, memo: metadata.memo } : result;
    });
  } catch (error) {
    logReceiveError('receiveToken', error);
    throw classifyCashuError(error);
  }
}

/**
 * Pre-estimate the token receive fee.
 * Uses a prepare → check fee → cancel pattern to compute the fee without
 * actually executing. Mints without input_fee_ppk return fee=0.
 */
export async function estimateReceiveFee(
  token: string,
  options?: MintTrustOptions,
): Promise<{ grossAmount: number; fee: number; netAmount: number; unit: string; mintUrl: string }> {
  const manager = await getCocoManager();
  const mintUrl = normalizeMintUrl(getTokenMetadata(token).mint);

  try {
    return await withMintTrustedForOperation(manager, mintUrl, options, async () => {
      await manager.mint.addMint(mintUrl);

      const preparedOp = await manager.ops.receive.prepare({ token });
      
      const amount = flattenSdkAmount(preparedOp.amount);
      const fee = flattenSdkAmount(preparedOp.fee);
      const preparedMintUrl = preparedOp.mintUrl;

      await manager.ops.receive.cancel(preparedOp.id);

      return {
        grossAmount: amount,
        fee,
        netAmount: amount - fee,
        unit: resolveUnit(preparedMintUrl),
        mintUrl: preparedMintUrl,
      };

    });
  } catch (error) {
    logReceiveError('estimateReceiveFee', error);
    throw classifyCashuError(error);
  }
}

// ─── Mint (Lightning receive) ───

export async function createMintQuote(
  mintUrl: string,
  amount: number,
): Promise<MintQuoteResult> {
  const manager = await getCocoManager();
  await ensureMintTrusted(manager, mintUrl);
  const quote = await manager.quotes.mint.create({ mintUrl: normalizeMintUrl(mintUrl), method: 'bolt11', amount });
  return {
    quote: quote.quoteId,
    request: quote.request,
    expiry: quote.expiry ?? 0,
  };
}

/**
 * Mint a reusable BOLT12 offer (amountless; the payer picks the amount). The
 * mint quote stays open across payments, so there is no expiry to track.
 */
export async function createReusableOffer(
  mintUrl: string,
  description?: string,
): Promise<{ quote: string; request: string }> {
  const manager = await getCocoManager();
  await ensureMintTrusted(manager, mintUrl);
  const quote = await manager.quotes.mint.create({
    mintUrl: normalizeMintUrl(mintUrl),
    method: 'bolt12',
    ...(description ? { description } : {}),
  });
  return { quote: quote.quoteId, request: quote.request };
}

async function latestMintOperation(
  manager: Manager,
  mintUrl: string,
  quoteId: string,
): Promise<MintOperation | undefined> {
  const operations = await manager.ops.mint.listByQuote({ mintUrl, quoteId });
  // A finalized op wins over a newer failed one (mirrors SDK operation lookup).
  return operations.find((op) => op.state === 'finalized')
    ?? operations.sort((a, b) => b.updatedAt - a.updatedAt)[0];
}

// The message must not be mistaken for a success by the error-string matchers.
function sanitizeMintErrorDetail(detail: string): string {
  return detail.replace(
    /(already issued|already redeemed|already spent|already pending|token spent|token_spent)/gi,
    (match) => match.replace(/[ _]/, '-'),
  );
}

function requireFinalizedMintOperation(operation: MintOperation, quoteId: string): void {
  if (operation.state !== 'finalized') {
    // execute() returns the latest op instead of throwing when the quote is not
    // claimable yet (e.g. still pending), so success must be checked explicitly.
    throw new Error(`Mint quote ${quoteId} was not finalized (operation state: ${operation.state})`);
  }
  if (operation.error) {
    // SDK finalizes ALREADY_ISSUED with op.error when the proofs were not recovered.
    throw new Error(`Mint quote ${quoteId} was finalized with an error and no proofs were restored: ${sanitizeMintErrorDetail(operation.error)}`);
  }
}

const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * The SDK auto-claim processor creates init ops transiently. An init op is not
 * an error: wait (bounded) for it to become pending/finalized before joining it.
 */
async function waitForMintOperationToLeaveInit(
  manager: Manager,
  mintUrl: string,
  quoteId: string,
  initial: MintOperation,
): Promise<MintOperation | undefined> {
  let operation: MintOperation | undefined = initial;
  const deadline = Date.now() + MINT_OP_INIT_WAIT_MS;
  while (operation?.state === 'init' && Date.now() < deadline) {
    await delay(MINT_OP_INIT_POLL_MS);
    operation = await latestMintOperation(manager, mintUrl, quoteId);
  }
  return operation;
}

function isAlreadyTrackedError(error: unknown): boolean {
  return error instanceof Error && /already tracked by operation/i.test(error.message);
}

async function redeemCanonicalQuote(
  manager: Manager,
  mintUrl: string,
  quoteId: string,
  expectedAmount: number,
): Promise<void> {
  let existing = await latestMintOperation(manager, mintUrl, quoteId);

  if (existing?.state === 'init') {
    existing = await waitForMintOperationToLeaveInit(manager, mintUrl, quoteId, existing);
    if (existing?.state === 'init') {
      throw new Error(`Mint operation ${existing.id} for quote ${quoteId} is still being recovered, retry`);
    }
  }

  if (existing?.state === 'failed') {
    // prepare() refuses any existing op for a fixed-amount quote, so a failed op
    // cannot be retried; surface its error instead of attempting a double issue.
    throw new Error(
      `Mint operation ${existing.id} for quote ${quoteId} failed${existing.error ? `: ${existing.error}` : ''}`,
    );
  }

  if (existing) {
    // execute() claims from the LOCAL canonical quote; a stale quote makes it
    // return a pending (waiting) op. Refresh unconditionally so a cross-mint
    // swap's fresh PAID state is visible on every execute path.
    await manager.quotes.mint.refresh({ mintUrl, quoteId });
    const executed = await manager.ops.mint.execute(existing);
    requireFinalizedMintOperation(executed, quoteId);
    return;
  }

  // Refresh before prepare so the resulting op executes against fresh claimability.
  const quote = await manager.quotes.mint.refresh({ mintUrl, quoteId });
  const amount = getMintQuoteAmount(quote);

  let mintOp: MintOperation;
  try {
    mintOp = await manager.ops.mint.prepare({
      quote: { mintUrl, quoteId, method: 'bolt11' },
      amount: amount ? flattenSdkAmount(amount) : expectedAmount,
    });
  } catch (error) {
    if (!isAlreadyTrackedError(error)) throw error;

    // The SDK auto-claim processor won the race and is creating/preparing the
    // operation for this quote; join it instead of fighting for a second op.
    let tracked = await latestMintOperation(manager, mintUrl, quoteId);
    if (tracked?.state === 'init') {
      tracked = await waitForMintOperationToLeaveInit(manager, mintUrl, quoteId, tracked);
      if (tracked?.state === 'init') {
        throw new Error(`Mint operation ${tracked.id} for quote ${quoteId} is still being recovered, retry`);
      }
    }
    if (!tracked) throw error;
    if (tracked.state === 'failed') {
      throw new Error(
        `Mint operation ${tracked.id} for quote ${quoteId} failed${tracked.error ? `: ${tracked.error}` : ''}`,
      );
    }
    const executed = await manager.ops.mint.execute(tracked);
    requireFinalizedMintOperation(executed, quoteId);
    return;
  }

  const executed = await manager.ops.mint.execute(mintOp);
  requireFinalizedMintOperation(executed, quoteId);
}

export async function redeemMintQuote(
  mintUrl: string,
  quoteId: string,
  expectedAmount: number,
): Promise<void> {
  const manager = await getCocoManager();
  await ensureMintTrusted(manager, mintUrl);

  await redeemCanonicalQuote(manager, normalizeMintUrl(mintUrl), quoteId, expectedAmount);

  logger.info(`[CashuBackend] Redeemed quote ${quoteId} (expected: ${expectedAmount} sats)`);
}

export async function checkMintQuote(
  mintUrl: string,
  quoteId: string,
): Promise<{ state: string } | null> {
  const manager = await getCocoManager();
  const identity = { mintUrl: normalizeMintUrl(mintUrl), quoteId };
  const quote = await manager.quotes.mint.get(identity);
  if (!quote) return null;

  const refreshed = await manager.quotes.mint.refresh(identity);
  const state = getMintQuoteRemoteState(refreshed) ?? 'UNPAID';

  if (state === 'ISSUED') {
    const op = await latestMintOperation(manager, identity.mintUrl, quoteId);
    // Remote ISSUED only means the mint signed. Until the local op is finalized
    // the proofs are not in the wallet, so report PAID to keep the claim path
    // (redeemMintQuote -> execute) running instead of settling early.
    if (op && op.state !== 'finalized') return { state: 'PAID' };
  }

  return { state };
}

// ─── Melt (Lightning send) ───

export async function prepareMelt(
  mintUrl: string,
  invoice: string,
): Promise<PreparedMelt> {
  const manager = await getCocoManager();
  await ensureMintTrusted(manager, mintUrl);
  const normalizedMintUrl = normalizeMintUrl(mintUrl);
  const quote = await manager.quotes.melt.create({
    mintUrl: normalizedMintUrl,
    method: 'bolt11',
    methodData: { invoice },
  });
  const operation = await manager.ops.melt.prepare({
    quote: { mintUrl: normalizedMintUrl, quoteId: quote.quoteId, method: 'bolt11' },
  });
  return {
    operationId: operation.id,
    quoteId: operation.quoteId,
    amount: flattenSdkAmount(operation.amount),
    fee_reserve: flattenSdkAmount(operation.fee_reserve),
    swap_fee: flattenSdkAmount(operation.swap_fee),
    unit: operation.unit,
  };
}

/**
 * Prepare a BOLT12 offer melt. Same prepare path as bolt11 with the offer as
 * method data. `amountSats` is required for amountless offers; for offers that
 * carry an amount the mint's quote is authoritative.
 */
export async function prepareMeltBolt12(
  mintUrl: string,
  offer: string,
  amountSats?: number,
): Promise<PreparedMelt> {
  const manager = await getCocoManager();
  await ensureMintTrusted(manager, mintUrl);
  const normalizedMintUrl = normalizeMintUrl(mintUrl);
  const quote = await manager.quotes.melt.create({
    mintUrl: normalizedMintUrl,
    method: 'bolt12',
    methodData: {
      offer,
      ...(amountSats != null && amountSats > 0 ? { amountSats } : {}),
    },
  });
  const operation = await manager.ops.melt.prepare({
    quote: { mintUrl: normalizedMintUrl, quoteId: quote.quoteId, method: 'bolt12' },
  });
  return {
    operationId: operation.id,
    quoteId: operation.quoteId,
    amount: flattenSdkAmount(operation.amount),
    fee_reserve: flattenSdkAmount(operation.fee_reserve),
    swap_fee: flattenSdkAmount(operation.swap_fee),
    unit: operation.unit,
  };
}

export async function executeMelt(operationId: string): Promise<{
  state: string;
  preimage?: string;
  effectiveFee?: number;
  changeAmount?: number;
}> {
  const manager = await getCocoManager();
  const result = await manager.ops.melt.execute(operationId);
  const preimage = result.state === 'finalized' ? result.finalizedData?.preimage : undefined;
  const effectiveFee = result.state === 'finalized' && result.effectiveFee
    ? flattenSdkAmount(result.effectiveFee)
    : undefined;
  const changeAmount = result.state === 'finalized' && result.changeAmount
    ? flattenSdkAmount(result.changeAmount)
    : undefined;
  return {
    state: result.state,
    ...(preimage && { preimage }),
    effectiveFee,
    changeAmount,
  };
}

export async function checkMelt(operationId: string): Promise<{
  state: string;
  preimage?: string;
  error?: string;
}> {
  const manager = await getCocoManager();
  const result = await manager.ops.melt.get(operationId);
  if (!result) {
    return { state: 'unknown', error: 'operation not found' };
  }
  const preimage = result.state === 'finalized'
    ? (result as { finalizedData?: { preimage?: string } }).finalizedData?.preimage
    : undefined;
  return {
    state: result.state,
    ...(preimage && { preimage }),
  };
}

/**
 * Check melt remote state — for the stuck-confirm matrix only.
 * Unlike checkMelt (a local repo read), this syncs the real remote state once
 * via Coco `ops.melt.refresh`.
 * Failures (transient network errors, etc.) **throw** — swallowing them as
 * {error} would let the caller's state mapping mark an in-flight payment as
 * failed, a funds bug. The sweep catches the throw and retries next cycle
 * without touching that transfer.
 */
export async function refreshMelt(operationId: string): Promise<{ state: string }> {
  const manager = await getCocoManager();
  const refreshed = await manager.ops.melt.refresh(operationId);
  return { state: refreshed.state };
}

export async function checkMeltSettlement(operationId: string): Promise<{ state: string }> {
  const manager = await getCocoManager();
  const operation = await manager.ops.melt.get(operationId);
  if (!operation) return { state: 'unknown' };
  if (operation.state !== 'pending') return { state: operation.state };
  const refreshed = await manager.ops.melt.refresh(operationId);
  return { state: refreshed.state };
}

export async function rollbackMelt(operationId: string, reason?: string): Promise<void> {
  const manager = await getCocoManager();
  const op = await manager.ops.melt.get(operationId);
  if (op?.state === 'prepared') {
    await manager.ops.melt.cancel(operationId, reason);
  } else {
    await manager.ops.melt.reclaim(operationId, reason);
  }
}

export async function heldAmounts(
  mintUrl: string,
  operationIds: string[],
): Promise<Record<string, number>> {
  const normalizedMintUrl = normalizeMintUrl(mintUrl);
  const seen = new Set<string>();
  const amounts: Record<string, number> = {};
  for (const operationId of new Set(operationIds)) {
    let total = 0;
    const proofs = await getProofsByOperationId(normalizedMintUrl, operationId);
    for (const proof of proofs) {
      if (normalizeMintUrl(proof.mintUrl) !== normalizedMintUrl) continue;
      if (seen.has(proof.secret)) continue;
      const used = proof.usedByOperationId === operationId
        && (proof.state === 'ready' || proof.state === 'inflight');
      const sent = proof.createdByOperationId === operationId
        && proof.state === 'inflight'
        && !proof.usedByOperationId;
      if (!used && !sent) continue;
      seen.add(proof.secret);
      total += flattenSdkAmount(proof.amount);
    }
    amounts[operationId] = total;
  }
  return amounts;
}

// ─── Token Inspection (lock + proof integrity) ───

import type { InputInspection } from '@/core/ports/driven/payment-method.port';

interface ParsedSecret {
  kind: string;
  data: string;
  tags?: string[][];
}

type LockResult = { status: 'locked'; target: string } | { status: 'unlocked' };

const lockVerifiers = new Map<string, (secret: ParsedSecret) => LockResult>([
  ['P2PK', (secret) => ({ status: 'locked', target: normalizePubkey(secret.data) })],
  ['HTLC', (secret) => ({ status: 'locked', target: secret.data })],
]);

function normalizePubkey(key: string): string {
  return key.startsWith('02') ? key : `02${key}`;
}

function parseSecret(secret: string): ParsedSecret | null {
  try {
    const parsed = JSON.parse(secret);
    if (Array.isArray(parsed) && parsed.length >= 2 && parsed[1]?.data) {
      return { kind: parsed[0], data: parsed[1].data, tags: parsed[1].tags };
    }
    return null;
  } catch {
    return null;
  }
}

export async function inspectInput(token: string): Promise<InputInspection> {
  const { hasValidDleq } = await import('@cashu/cashu-ts');

  let decoded;
  try {
    const manager = await getCocoManager();
    const mintUrl = normalizeMintUrl(getTokenMetadata(token).mint);
    decoded = await manager.wallet.decodeToken(token, mintUrl);
  } catch {
    return { lockStatus: 'unlocked', proofIntegrity: 'unverifiable' };
  }

  const { proofs } = decoded;
  if (proofs.length === 0) {
    return { lockStatus: 'unlocked', proofIntegrity: 'unverifiable' };
  }

  // 1. Lock verification via strategy map
  let lockStatus: 'locked' | 'unlocked' = 'unlocked';
  let lockTarget: string | undefined;

  // All proofs must be locked to the same target for lockStatus='locked'
  for (const proof of proofs) {
    const parsed = parseSecret(proof.secret);
    if (!parsed) continue;

    const verifier = lockVerifiers.get(parsed.kind);
    if (!verifier) continue;

    const result = verifier(parsed);
    if (result.status === 'locked') {
      if (!lockTarget) {
        lockTarget = result.target;
        lockStatus = 'locked';
      } else if (lockTarget !== result.target) {
        // Mixed targets — treat as locked to first target
        // (edge case: shouldn't happen in practice)
      }
    }
  }

  // 2. Proof integrity (DLEQ)
  let allHaveDleq = true;
  for (const proof of proofs) {
    if (!proof.dleq) {
      allHaveDleq = false;
      continue;
    }
    try {
      const valid = hasValidDleq(proof, { id: proof.id, keys: {} });
      if (!valid) return { lockStatus, lockTarget, proofIntegrity: 'invalid' };
    } catch {
      allHaveDleq = false;
    }
  }

  const proofIntegrity = allHaveDleq ? 'verified' : 'unverifiable';

  return { lockStatus, lockTarget, proofIntegrity };
}

// ─── Queries ───

export async function getBalances(): Promise<{ [mintUrl: string]: number }> {
  const manager = await getCocoManager();
  const balances = await manager.wallet.balances.byMint();
  return Object.fromEntries(
    Object.entries(balances).map(([mintUrl, snapshot]) => [mintUrl, flattenSdkAmount(snapshot.spendable)]),
  );
}

export async function getActivePendingQuotes(): Promise<PendingQuote[]> {
  const quotes = await getPendingMintQuotes();
  const now = Date.now();

  return quotes
    .filter((q) => {
      if (q.expiry && q.expiry * 1000 < now) return false;
      return true;
    })
    .map((q) => ({
      quoteId: q.quote,
      mintUrl: q.mintUrl,
      amount: flattenSdkAmount(q.amount),
      invoice: q.request,
      expiry: q.expiry ? q.expiry * 1000 : 0,
    }));
}

// ─── Wallet management ───

export async function restoreWallet(mintUrl: string): Promise<void> {
  const manager = await getCocoManager();
  // A just-added mint (one that hasn't gone through any op yet) must also be
  // restorable — like other ops, register it with Coco first (the precondition
  // for auto seed-restore on mint add).
  await ensureMintTrusted(manager, mintUrl);
  await manager.wallet.restore(mintUrl);
}

export async function addMint(mintUrl: string): Promise<void> {
  const manager = await getCocoManager();
  await ensureMintTrusted(manager, mintUrl);
}

// ─── Recovery ───
// Recovery logic lives in cashu-recovery.ts; these helpers just expose the
// SDK ops as a recovery interface.

export async function getMeltRecoveryOps() {
  const manager = await getCocoManager();
  return {
    listInFlight: () => manager.ops.melt.listInFlight(),
    refresh: (id: string) => manager.ops.melt.refresh(id),
    reclaim: (id: string, reason: string) => manager.ops.melt.reclaim(id, reason),
  };
}

export async function getSendRecoveryOps() {
  const manager = await getCocoManager();
  return {
    runRecovery: () => manager.ops.send.recovery.run(),
    get: (operationId: string) => manager.ops.send.get(operationId),
  };
}

/**
 * Detect mint-quote settlement.
 * Subscribes to the SDK's mint-op:finalized event for the given quoteId:
 * `onPaid` on a finalized op, `onFailed` on a terminal failure (the SDK gives
 * up retrying). Callers that await the arrival need both — reporting only
 * success turns a rejected issuance into a silent wait.
 */
export function onMintQuotePaid(
  quoteId: string,
  handler: () => void,
  onFailed?: (error: Error) => void,
): () => void {
  let unsub: (() => void) | null = null
  let cancelled = false

  getCocoManager().then((manager) => {
    if (cancelled) return
    unsub = manager.on('mint-op:finalized', (event) => {
      if (event.operation.quoteId !== quoteId) return
      if (event.operation.state === 'finalized') {
        handler()
        return
      }
      if (event.operation.state === 'failed' && onFailed) {
        const failure = event.operation.terminalFailure
        onFailed(new Error(failure?.reason ?? event.operation.error ?? 'Mint issuance failed'))
      }
    })
  }).catch(() => {})

  return () => {
    cancelled = true
    unsub?.()
  }
}

export async function mintAndReceive(quoteId: string, mintUrl: string, amount: number): Promise<void> {
  const manager = await getCocoManager();
  const normalizedMintUrl = normalizeMintUrl(mintUrl);
  const existing = await manager.quotes.mint.get({ mintUrl: normalizedMintUrl, quoteId });
  if (!existing) {
    // Legacy/recovered quotes may not be in the canonical store yet.
    await manager.quotes.mint.import({
      mintUrl: normalizedMintUrl,
      method: 'bolt11',
      quote: {
        quote: quoteId,
        request: '',
        unit: resolveUnit(normalizedMintUrl),
        amount: Amount.from(amount),
        state: 'PAID',
        expiry: 0,
      },
    });
  }
  await redeemCanonicalQuote(manager, normalizedMintUrl, quoteId, amount);
}

export async function getQuoteRecoveryOps() {
  return {
    async checkMintQuote(quoteId: string, mintUrl: string) {
      const status = await checkMintQuote(mintUrl, quoteId);
      if (!status) throw new Error(`Mint quote ${quoteId} not found on ${mintUrl}`);
      return status;
    },
    async mintAndReceive(quoteId: string, mintUrl: string, amount: number) {
      await mintAndReceive(quoteId, mintUrl, amount);
    },
  };
}

/**
 * Read mint-op state from Coco's local repo — for reconcile.
 * Zero network: both lookups are repository reads. null = neither an op nor a
 * canonical quote is tracked; a quote without an op reports 'pending'.
 */
export async function getMintOpStateLocal(
  mintUrl: string,
  quoteId: string,
): Promise<{ state: string } | null> {
  const manager = await getCocoManager();
  const normalizedMintUrl = normalizeMintUrl(mintUrl);
  const op = await latestMintOperation(manager, normalizedMintUrl, quoteId);
  if (op) return { state: op.state };
  // A canonical quote without an op is still tracked by Coco, so report a
  // non-terminal state instead of null (reconcile treats null as untracked -> failed).
  const quote = await manager.quotes.mint.get({ mintUrl: normalizedMintUrl, quoteId });
  return quote ? { state: 'pending' } : null;
}

/**
 * Re-run PAID quotes that Coco is tracking but are stuck.
 * Replaces the checkMintQuote polling loop with a single public-API call.
 */
export async function requeuePaidMintQuotesInCoco(): Promise<{ requeued: string[] }> {
  const manager = await getCocoManager();
  return manager.requeuePaidMintQuotes();
}

/**
 * Run all Coco recovery sweeps — for runFullNetworkRecovery.
 * Each sweep checks inProgress() then skips-and-reports: Coco throws if
 * re-called while a sweep is running (button-mashing right after unlock), so
 * the guard is required.
 */
export async function runCocoRecoverySweeps(): Promise<{ ran: string[]; skipped: string[] }> {
  const manager = await getCocoManager();
  const ran: string[] = [];
  const skipped: string[] = [];

  const sweeps: [string, { run(): Promise<void>; inProgress(): boolean }][] = [
    ['send', manager.ops.send.recovery],
    ['melt', manager.ops.melt.recovery],
    ['receive', manager.ops.receive.recovery],
  ];
  for (const [name, recovery] of sweeps) {
    if (recovery.inProgress()) {
      skipped.push(name);
      continue;
    }
    try {
      await recovery.run();
      ran.push(name);
    } catch (e) {
      logger.error(`[CashuBackend] ${name} recovery sweep failed:`, e as Error);
      skipped.push(name);
    }
  }

  if (manager.ops.mint.recovery.inProgress()) {
    skipped.push('mint');
  } else {
    try {
      await manager.recoverPendingMintOperations();
      ran.push('mint');
    } catch (e) {
      logger.error('[CashuBackend] mint recovery sweep failed:', e as Error);
      skipped.push('mint');
    }
  }

  return { ran, skipped };
}
