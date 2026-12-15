import test from 'node:test'
import assert from 'node:assert/strict'
import { QueryObserver } from '@tanstack/react-query'
import { client, request, invalidateAfterWrite } from '../src/api.js'
import { chartTicks, duration, elapsed, ms, percent, stamp } from '../src/display.js'

test('distinguishes missing measurements from zero and rounds display values', () => {
  for (const format of [ms, percent, duration, stamp]) assert.equal(format(null), '—')
  assert.equal(ms(0), '0 ms')
  assert.equal(ms(1234.56), '1,235 ms')
  assert.equal(percent(0), '0.00%')
  assert.equal(percent(99.987), '99.99%')
})
test('formats elapsed time across partial seconds, minutes and hours', () => {
  for (const [n, label] of [
    [-1, '0s'],
    [0, '0s'],
    [1, '<1s'],
    [59999, '59s'],
    [60000, '1m 0s'],
    [3599999, '59m 59s'],
    [3600000, '1h 0m'],
  ])
    assert.equal(duration(n), label)
  assert.equal(
    elapsed({ startedAt: '2025-01-01T23:59:00Z', resolvedAt: '2025-01-02T01:01:00Z' }),
    '1h 2m',
  )
})
test('keeps the chart scale above the maximum using evenly spaced integer ticks', () => {
  for (const max of [0, 1, 4, 4.2, 37, 40, 100, 1499, 10000]) {
    const ticks = chartTicks(max)
    assert.equal(ticks.length, 5)
    assert(ticks.at(-1) > max)
    assert(ticks[1] > 0)
    ticks.forEach((n, i) => {
      assert(Number.isInteger(n))
      assert.equal(n, ticks[1] * i)
    })
  }
})
test('sends typed Quick Check settings with the current token and returns only the data', async (t) => {
  const signal = AbortSignal.timeout(10000)
  const body = { url: 'https://example.com/', slowThresholdMs: 1250 }
  const mock = t.mock.method(globalThis, 'fetch', async () =>
    Response.json({ data: { status: 'operational' } }),
  )
  const result = await request('/quick-check', 'POST', body, 'test-token', signal)
  const [url, options] = mock.mock.calls[0].arguments
  assert.equal(url, '/api/quick-check')
  assert.equal(options.method, 'POST')
  assert.equal(options.headers.Authorization, 'Bearer test-token')
  assert.equal(options.headers['Content-Type'], 'application/json')
  assert.deepEqual(JSON.parse(options.body), body)
  assert.equal(options.signal, signal)
  assert.deepEqual(result, { status: 'operational' })
})
test('announces a session expiry only for an authenticated 401', async (t) => {
  globalThis.window = new EventTarget()
  t.after(() => {
    delete globalThis.window
  })
  const expired = []
  window.addEventListener('session-expired', (e) => expired.push(e.detail))
  t.mock.method(globalThis, 'fetch', async () =>
    Response.json({ error: { message: 'Please sign in again.' } }, { status: 401 }),
  )
  await assert.rejects(request('/auth/login', 'POST', {}), /Please sign in again/)
  assert.deepEqual(expired, [])
  await assert.rejects(request('/settings', 'GET', null, 'session A'), /Please sign in again/)
  assert.deepEqual(expired, ['session A'])
})
test('explains network failures, hides invalid server responses and preserves cancellation', async (t) => {
  const mock = t.mock.method(globalThis, 'fetch', async () => {
    throw Error('unavailable')
  })
  await assert.rejects(request('/monitors'), /Cannot reach APIWatch/)
  mock.mock.mockImplementation(async () => new Response('<html>Error</html>', { status: 500 }))
  await assert.rejects(request('/monitors'), /API server is unavailable/)
  const error = new DOMException('Cancelled', 'AbortError')
  mock.mock.mockImplementation(async () => {
    throw error
  })
  await assert.rejects(request('/monitors'), (e) => e === error)
})
test('removes deleted history without refetching mounted details or changing another account', async (t) => {
  const detail = ['owner', '/monitors/abc123']
  const history = ['owner', '/monitors/abc123/checks?page=1']
  const summary = ['owner', '/dashboard?hours=24']
  const other = ['other', '/dashboard?hours=24']
  for (const key of [detail, history, summary, other]) client.setQueryData(key, {})
  const read = t.mock.fn(async () => ({}))
  const observer = new QueryObserver(client, { queryKey: detail, queryFn: read, staleTime: Infinity })
  const unsubscribe = observer.subscribe(() => {})
  t.after(() => {
    unsubscribe()
    client.clear()
  })
  await invalidateAfterWrite('owner', { method: 'DELETE', path: '/monitors/abc123/permanent' })
  assert.equal(client.getQueryState(history), undefined)
  assert.equal(client.getQueryState(detail).isInvalidated, false)
  assert.equal(read.mock.callCount(), 0)
  assert.equal(client.getQueryState(summary).isInvalidated, true)
  assert.equal(client.getQueryState(other).isInvalidated, false)
})
