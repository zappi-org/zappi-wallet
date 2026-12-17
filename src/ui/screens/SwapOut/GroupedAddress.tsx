import { groupAddress } from './payout-form'

/**
 * The full address in 4-character groups. The grouping is spacing only (no space characters), so
 * selecting and copying the text yields the raw address; break-all keeps 62-character addresses inside.
 */
export function GroupedAddress({ address }: { address: string }) {
  return (
    <p
      className="mt-1 font-mono text-body font-medium text-foreground break-all leading-relaxed"
      data-testid="swap-out-confirm-address"
      data-address={address}
    >
      {groupAddress(address).map((chunk, index) => (
        <span key={index} className="mr-[0.6ch]">
          {chunk}
        </span>
      ))}
    </p>
  )
}
