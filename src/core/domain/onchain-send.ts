/** Onchain send domain helpers — pure, no I/O. */

export interface OnchainSendMetadata {
  address: string
  quoteId: string
  feeId: number
  feeSats?: number
}

/** Metadata stored on the outgoing transaction (shared by the operator and the bridge). */
export function buildOnchainSendMetadata(details: OnchainSendMetadata): OnchainSendMetadata {
  return {
    address: details.address,
    quoteId: details.quoteId,
    feeId: details.feeId,
    ...(details.feeSats !== undefined && { feeSats: details.feeSats }),
  }
}
