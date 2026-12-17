// Request handler for POST /api/stats, free of Workers-specific types so it can
// be unit tested. Never logs or echoes anything from the request.
import { MAX_BODY_BYTES, parseStatsBody, toDataPoint, utcDay, type DataPoint } from './validate'

export interface StatsDataset {
  writeDataPoint(point: DataPoint): void
}

export interface StatsEnv {
  USAGE_STATS?: StatsDataset
}

const respond = (status: number, headers?: Record<string, string>) =>
  new Response(null, { status, headers })

export async function handleStats(
  request: Request,
  env: StatsEnv,
  now: Date = new Date(),
): Promise<Response> {
  if (request.method !== 'POST') return respond(405, { Allow: 'POST' })

  // Cheap pre-check on the declared length; the real size is checked on the bytes.
  const declared = Number(request.headers.get('content-length'))
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) return respond(413)

  const bytes = new Uint8Array(await request.arrayBuffer())
  if (bytes.byteLength > MAX_BODY_BYTES) return respond(413)

  const parsed = parseStatsBody(new TextDecoder().decode(bytes))
  if (!parsed.ok) return respond(400)

  const day = utcDay(now)
  const dataset = env.USAGE_STATS
  if (dataset) {
    for (const ev of parsed.events) {
      try {
        dataset.writeDataPoint(toDataPoint(ev, parsed.app, day))
      } catch {
        // Statistics are best effort; never fail the client or log content.
      }
    }
  }
  return respond(204)
}
