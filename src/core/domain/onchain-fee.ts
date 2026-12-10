/** Onchain fee option selection — pure domain, no I/O. */

export const ONCHAIN_DEFAULT_TARGET_BLOCKS = 3

export interface OnchainFeeOption {
  id: number
  fee: number
  targetBlocks: number
}

export function selectOnchainFeeOption<T extends OnchainFeeOption>(
  options: readonly T[],
  targetBlocks: number = ONCHAIN_DEFAULT_TARGET_BLOCKS,
): T | undefined {
  const target = Number.isFinite(targetBlocks) ? targetBlocks : ONCHAIN_DEFAULT_TARGET_BLOCKS

  let best: T | undefined
  let bestIsBelow = false
  for (const option of options) {
    if (!Number.isFinite(option.targetBlocks)) continue
    const isBelow = option.targetBlocks <= target
    if (!best) {
      best = option
      bestIsBelow = isBelow
    } else if (isBelow !== bestIsBelow) {
      // Any option at or below the target beats every option above it.
      if (isBelow) {
        best = option
        bestIsBelow = true
      }
    } else if (option.targetBlocks === best.targetBlocks) {
      if (option.fee < best.fee || (option.fee === best.fee && option.id < best.id)) best = option
    } else if (isBelow ? option.targetBlocks > best.targetBlocks : option.targetBlocks < best.targetBlocks) {
      best = option
    }
  }
  return best
}
