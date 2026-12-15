import { describe, it, expect } from 'vitest'
import { transition } from '../src/services/incident.service.js'
import { metrics } from '../src/services/analytics.service.js'
import { approvedTarget, readConfig } from '../src/config/env.js'
import { classifyHttp, classifyNetwork, publicAddress } from '../src/services/healthCheck.service.js'
import { paging, range } from '../src/validators/index.js'

describe('failure and recovery', () => {
  it.each([
    ['F', 'unstable', 0, 0],
    ['FF', 'unstable', 0, 0],
    ['FFS', 'operational', 0, 0],
    ['FFF', 'down', 1, 0],
    ['FFFFF', 'down', 1, 0],
    ['FFFS', 'recovering', 1, 0],
    ['FFFSF', 'down', 1, 0],
    ['FFFSS', 'operational', 1, 1],
    ['FFFSD', 'degraded', 1, 1],
    ['FFFSSFFF', 'down', 2, 1],
  ])('%s', (sequence, status, opens, resolutions) => {
    let state = { failures: 0, successes: 0, incidentOpen: false }
    const actions = []
    for (const x of sequence) {
      state = transition(state, { ok: x !== 'F', slow: x === 'D', checkedAt: new Date() })
      actions.push(state.action)
    }
    expect(state.status).toBe(status)
    expect(actions.filter((a) => a === 'open')).toHaveLength(opens)
    expect(actions.filter((a) => a === 'resolve')).toHaveLength(resolutions)
  })
})
it('uses nearest rank for successful latency, excludes unresolved recovery times', () => {
  const histogram = Array.from({ length: 20 }, (_, i) => ({ _id: i + 1, count: 1 }))
  expect(
    metrics(25, histogram, [{ startedAt: new Date(1000), resolvedAt: new Date(4000) }, {}]),
  ).toMatchObject({
    meanMs: 10.5,
    uptime: 80,
    p95Ms: 19,
    mttrMs: 3000,
    confirmed: 2,
    resolved: 1,
  })
  expect(metrics(0, [], [])).toMatchObject({ meanMs: null, uptime: null, p95Ms: null, mttrMs: null })
})
it('weights the nearest rank by sample count, including a percentile exactly on a boundary', () => {
  const rows = (fast) => [
    { _id: 10, count: fast },
    { _id: 900, count: 1 },
  ]
  expect(metrics(10, rows(9), [])).toMatchObject({ successes: 10, meanMs: 99, p95Ms: 900 })
  expect(metrics(20, rows(19), [])).toMatchObject({ successes: 20, p95Ms: 10 })
})
it('shows zero uptime and no latency for an all-failure window', () => {
  expect(metrics(5, [], [])).toMatchObject({ uptime: 0, meanMs: null, p95Ms: null })
  expect(metrics(5, [{ _id: 25, count: 0 }], [])).toMatchObject({ uptime: 0, meanMs: null, p95Ms: null })
})
it('accepts exactly 30 days and rejects invalid, reversed and future report ranges', () => {
  const day = 86400000
  const end = Date.now() - day
  const iso = (offset) => new Date(end + offset).toISOString()
  const to = iso(0)
  expect(range({ from: iso(-30 * day), to })).toEqual({
    $gte: new Date(end - 30 * day),
    $lte: new Date(end),
  })
  for (const query of [
    { from: to, to },
    { from: iso(1), to },
    { from: iso(-30 * day - 1), to },
    { to: iso(2 * day) },
    { from: 'bad-date' },
    { hours: '721' },
  ]) {
    expect(() => range(query)).toThrow()
  }
})
it('checks history page and size bounds', () => {
  expect(paging.parse({ page: '1', limit: '100' })).toEqual({ page: 1, limit: 100 })
  for (const q of [{ page: 0 }, { page: 100001 }, { limit: 0 }, { limit: 101 }, { page: 2.5 }])
    expect(paging.safeParse(q).success).toBe(false)
})
it('rejects missing secrets and unsafe endpoint configuration', () => {
  expect(() => readConfig({})).toThrow()
  for (const url of [
    'broken',
    'http://example.com',
    'https://127.0.0.1/',
    'https://[::1]',
    'https://user:pass@example.com',
    'https://example.com:9999/',
    'https://example.com/?key=s',
  ])
    expect(() => approvedTarget(url)).toThrow()
  expect(approvedTarget('https://example.com/health').url).toBe('https://example.com/health')
  for (const address of [
    '0.0.0.0',
    '127.0.0.1',
    '10.1.1.1',
    '172.18.0.2',
    '192.168.1.1',
    '169.254.169.254',
    '100.64.0.1',
    '::1',
    '::ffff:127.0.0.1',
    '224.0.0.1',
    '192.0.2.10',
  ])
    expect(publicAddress(address)).toBe(false)
  expect(publicAddress('93.184.216.34')).toBe(true)
})
it('reports symptoms without exposing network messages', () => {
  for (const [code, label] of Object.entries({
    EAI_AGAIN: 'DNS failure',
    ECONNREFUSED: 'Connection refused',
    ETIMEDOUT: 'Timeout',
    ECONNRESET: 'Connection failure',
    DEPTH_ZERO_SELF_SIGNED_CERT: 'TLS failure',
    CERT_HAS_EXPIRED: 'TLS failure',
    BLOCKED_ADDRESS: 'Destination blocked',
  }))
    expect(classifyNetwork({ cause: { code } })).toBe(label)
  expect(classifyNetwork({ name: 'AbortError' })).toBe('Aborted')
  expect(classifyHttp(429)).toBe('Rate limited')
  expect(classifyHttp(403)).toBe('Forbidden')
  expect(classifyHttp(302)).toBe('Redirect blocked')
})
