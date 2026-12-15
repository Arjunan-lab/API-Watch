import { expect, it, vi } from 'vitest'
import { approvedTarget } from '../src/config/env.js'
import { checkHttp } from '../src/services/healthCheck.service.js'
import { githubStatusUrl, githubIndicator } from '../src/services/githubStatus.js'

it.each(['none', 'minor', 'major', 'critical'])(
  'retains the GitHub indicator %s without the body',
  async (indicator) => {
    const target = approvedTarget(githubStatusUrl)
    const fake = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(Response.json({ status: { indicator, description: 'untrusted detail' } }))
    try {
      const observation = await checkHttp(
        {
          targetId: target.id,
          endpoint: target.url,
          expectedStatus: 200,
          timeoutMs: 5000,
          slowThresholdMs: 1000,
        },
        { targets: new Map([[target.id, target]]) },
      )
      expect(observation).toMatchObject({ ok: true, statusCode: 200, githubIndicator: indicator })
      expect(JSON.stringify(observation)).not.toContain('untrusted detail')
    } finally {
      fake.mockRestore()
    }
  },
)

it('never presents an unreadable status or HTTP error as a healthy report', async () => {
  for (const response of [
    new Response('invalid'),
    Response.json({ status: { indicator: 'unexpected' } }),
    Response.json({ status: { indicator: 'none' } }, { status: 503 }),
    Response.json({ status: { indicator: 'none' }, extra: 'x'.repeat(17000) }),
  ]) {
    expect(await githubIndicator(response)).toBeNull()
  }
})
