/** Fire-and-forget delivery of one serialized statistics batch. No retries, no persistence. */
export interface UsageStatsTransport {
  send(body: string): void
}
