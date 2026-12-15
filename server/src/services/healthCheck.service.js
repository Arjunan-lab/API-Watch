import { Agent } from 'undici'
import { githubStatusUrl, githubIndicator } from './githubStatus.js'
import { checkTarget, safeLookup } from './targets.js'
export { publicAddress, safeLookup } from './targets.js'

export function classifyHttp(code) {
  if (code >= 300 && code < 400) return 'Redirect blocked'
  return (
    {
      401: 'Unauthorized',
      403: 'Forbidden',
      404: 'Not found',
      429: 'Rate limited',
      500: 'Server error',
      503: 'Service unavailable',
    }[code] || (code >= 500 ? 'Server error' : 'Unexpected HTTP status')
  )
}
export function classifyNetwork(e) {
  const code = String(e.cause?.code || e.code || '')
  if (e.name === 'TimeoutError' || code === 'ETIMEDOUT' || code.includes('TIMEOUT')) return 'Timeout'
  if (e.name === 'AbortError') return 'Aborted'
  if (code === 'BLOCKED_ADDRESS') return 'Destination blocked'
  if (/ENOTFOUND|EAI_AGAIN|ENODATA/.test(code)) return 'DNS failure'
  if (/CERT|TLS|SSL|SELF_SIGNED|UNABLE_TO_VERIFY/.test(code)) return 'TLS failure'
  if (code === 'ECONNREFUSED') return 'Connection refused'
  return 'Connection failure'
}

export async function checkHttp(m, config) {
  const target = checkTarget(m, config)
  const lab = target.id === 'lab'
  const dispatcher = new Agent({
    connect: lab ? {} : { lookup: safeLookup, family: 4 },
    maxResponseSize: 65536,
  })
  const start = performance.now()
  let response
  try {
    response = await fetch(target.url, {
      method: 'GET',
      dispatcher,
      redirect: 'manual',
      headers: lab ? { 'x-lab-user': String(m.userId) } : {},
      signal: AbortSignal.timeout(m.timeoutMs),
    })
    const latencyMs = Math.round(performance.now() - start)
    const statusCode = response.status
    const redirected = statusCode >= 300 && statusCode < 400
    const ok = statusCode === m.expectedStatus && !redirected
    return {
      statusCode,
      latencyMs,
      ...(target.url === githubStatusUrl ? { githubIndicator: await githubIndicator(response) } : {}),
      ok,
      slow: ok && latencyMs > m.slowThresholdMs,
      errorType: ok ? null : classifyHttp(statusCode),
    }
  } catch (e) {
    return {
      statusCode: null,
      latencyMs: Math.round(performance.now() - start),
      ok: false,
      slow: false,
      errorType: classifyNetwork(e),
    }
  } finally {
    await response?.body?.cancel().catch(() => {})
    await dispatcher.destroy()
  }
}
