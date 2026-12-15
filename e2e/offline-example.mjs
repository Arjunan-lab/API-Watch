import { mock } from 'node:test'
import dns from 'node:dns'
import { setTimeout as delay } from 'node:timers/promises'

export const example = 'https://discovery.googleapis.com/discovery/v1/apis'

// This fixture runs in the browser-test process only. Keep APIWatch's routes,
// validation, scheduler, clock and MongoDB real. Supply the remote service locally.
export function offlineExample() {
  const resolve = dns.lookup
  const transport = globalThis.fetch
  const lookup = mock.method(dns, 'lookup', (host, options, callback) => {
    if (host !== new URL(example).hostname) return resolve(host, options, callback)
    queueMicrotask(() => callback(null, [{ address: '93.184.216.34', family: 4 }]))
  })
  const outbound = mock.method(globalThis, 'fetch', async (url, options) => {
    if (url === 'http://127.0.0.1:4188/demo/health') return transport(url, options)
    if (url !== example) throw Error('Unexpected URL in browser test')
    await delay(1300, undefined, { signal: options.signal })
    return Response.json({ status: 'ok' })
  })
  return () => {
    outbound.mock.restore()
    lookup.mock.restore()
  }
}
