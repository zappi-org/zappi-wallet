// Cloudflare Pages Function: POST /api/stats (usage statistics, opt-in clients).
// See docs/usage-stats-server.md. Logic lives in server/usage-stats/.
import { handleStats, type StatsEnv } from '../../server/usage-stats/handler'

export const onRequest = ({ request, env }: { request: Request; env: StatsEnv }) =>
  handleStats(request, env)
