import { it, expect, vi } from 'vitest'
import dns from 'node:dns'
import { createServer } from 'node:http'
import { approvedTarget } from '../src/config/env.js'
import { checkHttp } from '../src/services/healthCheck.service.js'
import { githubStatusUrl } from '../src/services/githubStatus.js'

const endpoint = 'https://probe.example.com/'
function probe(url) {
  const t = approvedTarget(url)
  return checkHttp(
    { targetId: t.id, endpoint: t.url, timeoutMs: 1000, expectedStatus: 200, slowThresholdMs: 500 },
    { targets: new Map([[t.id, t]]) },
  )
}

it('returns a timeout while a DNS lookup is still pending', async () => {
  let finish
  const lookup = vi.spyOn(dns, 'lookup').mockImplementation((host, options, callback) => {
    finish = () => callback(Object.assign(new Error('DNS failure'), { code: 'ENOTFOUND' }))
  })
  try {
    const result = await probe(endpoint)
    expect(lookup).toHaveBeenCalledOnce()
    expect(result).toMatchObject({ ok: false, statusCode: null, errorType: 'Timeout' })
  } finally {
    lookup.mockRestore()
    finish?.()
  }
}, 6000)

it('cancels an ordinary body and bounds the optional GitHub read even after headers arrive', async () => {
  let closed = 0
  const server = createServer((req, res) => {
    res.on('close', () => closed++)
    res.writeHead(200, { 'content-type': 'application/json' })
    res.write('{"status":')
    // Hold the body open until the client cancels or reaches its deadline.
  })
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const realFetch = globalThis.fetch
  const redirectToLab = vi
    .spyOn(globalThis, 'fetch')
    .mockImplementation((_, options) => realFetch('http://127.0.0.1:' + server.address().port, options))
  try {
    const standard = await probe(endpoint)
    expect(standard).toMatchObject({ ok: true, statusCode: 200 })
    await vi.waitFor(() => expect(closed).toBe(1))
    const github = await probe(githubStatusUrl)
    expect(github).toMatchObject({ ok: true, statusCode: 200, githubIndicator: null })
    await vi.waitFor(() => expect(closed).toBe(2))
  } finally {
    redirectToLab.mockRestore()
    server.closeAllConnections()
    await new Promise((resolve) => server.close(resolve))
  }
}, 8000)
