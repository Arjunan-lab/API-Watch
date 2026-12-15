import { expect, it, beforeAll, afterAll, afterEach, vi } from 'vitest'
import dns from 'node:dns'
import { Types } from 'mongoose'
import { Monitor, Check, Incident, Pause } from '../src/models/index.js'
import { defaults } from '../src/validators/index.js'
import { scheduler } from '../src/services/scheduler.service.js'
import { pastedTarget, publicTarget, checkTarget } from '../src/services/targets.js'

import { bootTestApp, makeAgent, registerUser } from './helpers.js'

const url = 'https://api.example.com/health?region=us'
const preset = 'https://example.com/'
const good = { statusCode: 200, latencyMs: 86, ok: true, slow: false, errorType: null }
const probe = vi.fn(async () => good)
let suite, config, jobs, owner, other
const agent = (engine = jobs, cfg = config) => makeAgent(cfg, engine, owner)
function resolveTo(...addresses) {
  const original = dns.lookup
  vi.spyOn(dns, 'lookup').mockImplementation((host, opts, callback) => {
    if (host !== 'api.example.com') return original(host, opts, callback)
    queueMicrotask(() =>
      callback(
        null,
        addresses.map((address) => ({ family: 4, address })),
      ),
    )
  })
  return (...next) => {
    addresses = next
  }
}
beforeAll(async () => {
  suite = await bootTestApp({ publicUrls: true, probe })
  ;({ config, jobs } = suite)
  owner = (await registerUser(suite.api, 'owner')).token
  other = (await registerUser(suite.api, 'other')).token
}, 180000)
afterEach(async () => {
  vi.restoreAllMocks()
  probe.mockReset()
  await suite.reset()
})
afterAll(async () => {
  await suite?.stop()
}, 30000)

it('accepts normalized public URLs and rejects restricted destinations and credentials', () => {
  expect(publicTarget('  HTTPS://API.EXAMPLE.COM:443/health?region=us ')).toEqual(publicTarget(url))
  for (const denied of [
    'http://example.com/',
    'https://127.0.0.1',
    'https://[::1]',
    'https://localhost',
    'https://host.internal',
    'https://host.local',
    'https://example.com:8443',
    'https://a:b@example.com',
    'https://example.com/?api_key=abc',
    'https://example.com/?access%5ftoken=abc',
    'https://example.com/#fragment',
    'https://example.com/' + 'a'.repeat(2048),
  ])
    expect(() => publicTarget(denied)).toThrow()
})
it('keeps preset-only deployments restricted and revalidates stored targets', async () => {
  const restricted = { ...config, allowPublicUrls: false }
  const { quick, call } = agent(jobs, restricted)
  await quick({ url }).expect(400)
  await call('post', '/monitors').send({ name: 'API', url }).expect(400)
  expect(probe).not.toHaveBeenCalled()
  await quick({ url: preset }).expect(200)
  const saved = { targetId: publicTarget(url).id, endpoint: url, custom: true }
  expect(() => checkTarget(saved, restricted)).toThrow()
  expect(() => checkTarget({ ...saved, endpoint: preset }, config)).toThrow()
})
it('requires a session, checks strict payloads and rate limits requests before dispatch', async () => {
  const { api, quick, call } = agent()
  await api.post('/api/quick-check').send({ url }).expect(401)
  for (const invalid of [
    { method: 'POST' },
    { headers: {} },
    { timeoutMs: 1000 },
    { expectedStatus: 302 },
    { interval: 300 },
    { targetId: 'lab' },
    { url: 'https://localhost/' },
    { url: '' },
    { slowThresholdMs: 0 },
    { expectedStatus: 900 },
  ])
    await quick({ url, ...invalid }).expect(400)
  await quick({ url }).expect(429)
  await call('post', '/monitors').send({ name: 'API', url, targetId: 'lab' }).expect(400)
  await call('post', '/monitors').send({ name: 'API', url, custom: true }).expect(400)
  expect(probe).not.toHaveBeenCalled()
})
it('blocks mixed public and private answers at both the socket and save stages', async () => {
  resolveTo('93.184.216.34', '10.0.0.5')
  const real = scheduler(config)
  try {
    const { quick, call } = agent(real)
    const denied = await quick({ url }).expect(400)
    expect(denied.body.error.message).toMatch(/restricted/)
    await call('post', '/monitors').send({ name: 'API', url }).expect(400)
    expect(await Monitor.countDocuments()).toBe(0)
  } finally {
    await real.stop()
  }
})
it('reports one-time results independently without saving data or triggering incidents', async () => {
  const { quick } = agent()
  for (const [status, observation] of [
    ['operational', good],
    ['degraded', { ...good, slow: true, latencyMs: 1800 }],
    ['failed', { ...good, statusCode: 503, ok: false, errorType: 'Service unavailable' }],
    ['failed', { ...good, statusCode: null, ok: false, errorType: 'Timeout', latencyMs: 5000 }],
  ]) {
    probe.mockResolvedValueOnce(observation)
    const res = await quick({ url }).expect(200)
    expect(res.body.data).toMatchObject({
      ...observation,
      status,
      url,
      expectedStatus: 200,
      slowThresholdMs: 1000,
      timeoutMs: 5000,
      existingMonitorId: null,
    })
  }
  expect(await Monitor.countDocuments()).toBe(0)
  expect(await Check.countDocuments()).toBe(0)
  expect(await Incident.countDocuments()).toBe(0)
})
it('saves a user-owned URL, schedules repeat checks, and keeps quick checks separate from history', async () => {
  resolveTo('93.184.216.34')
  const { call, quick } = agent()
  const input = { url, name: 'Public API', interval: 300, slowThresholdMs: 900 }
  const res = await call('post', '/monitors').send(input).expect(201)
  const m = res.body.data
  expect(m).toMatchObject({ endpoint: url, custom: true, interval: 300, slowThresholdMs: 900 })
  const path = '/monitors/' + m._id
  await call('get', path, other).expect(404)
  await call('post', '/monitors').send(input).expect(409)
  await jobs.tick()
  await jobs.tick()
  expect(probe).toHaveBeenCalledTimes(1)
  let saved = await Monitor.findById(m._id).lean()
  expect(+saved.nextCheckAt - +saved.lastCheckedAt).toBe(300000)
  expect((await quick({ url }).expect(200)).body.data.existingMonitorId).toBe(m._id)
  expect((await quick({ url }, other).expect(200)).body.data.existingMonitorId).toBeNull()
  expect(await Check.countDocuments()).toBe(1)
  await Monitor.updateOne({ _id: m._id }, { nextCheckAt: new Date(0) })
  await jobs.tick()
  expect(await Check.countDocuments({ source: 'scheduled' })).toBe(2)
  await call('post', path + '/check').expect(200)
  await call('patch', path + '/pause').expect(200)
  await call('post', path + '/check').expect(409)
  await call('delete', path).expect(200)
  expect((await quick({ url }).expect(200)).body.data.existingMonitorId).toBeNull()
  expect(await Check.countDocuments()).toBe(3)
})
it('permanently deletes only the selected owned monitor and its history under lock', async () => {
  resolveTo('93.184.216.34')
  const { api, call, quick } = agent()
  const input = { name: 'Public API', url }
  const id = (await call('post', '/monitors').send(input).expect(201)).body.data._id
  const path = '/monitors/' + id
  const filter = { monitorId: id }
  for (let i = 0; i < 3; i++) {
    probe.mockResolvedValueOnce({
      ...good,
      ok: false,
      statusCode: 503,
      errorType: 'Service unavailable',
    })
    await Monitor.updateOne({ _id: id }, { nextCheckAt: new Date(0) })
    await jobs.tick()
  }
  await call('patch', path + '/pause').expect(200)
  const keep = (await call('post', '/monitors', other).send(input).expect(201)).body.data._id
  await jobs.tick()
  const endpoint = path + '/permanent'
  await api.delete('/api' + endpoint).expect(401)
  await call('delete', endpoint, other).expect(404)
  await jobs.locked(id, async () => {
    await call('delete', endpoint).expect(409)
  })
  expect(await Check.countDocuments(filter)).toBe(3)
  expect(await Incident.countDocuments(filter)).toBe(1)
  expect(await Pause.countDocuments(filter)).toBe(1)
  expect((await call('delete', endpoint).expect(200)).body.data).toEqual({ _id: id, deleted: true })
  await call('delete', endpoint).expect(404)
  await call('get', path).expect(404)
  await jobs.tick()
  expect(await Monitor.findById(id)).toBeNull()
  for (const model of [Check, Incident, Pause]) expect(await model.countDocuments(filter)).toBe(0)
  expect(await Check.countDocuments({ monitorId: keep })).toBe(1)
  expect((await quick({ url }, other).expect(200)).body.data.existingMonitorId).toBe(keep)
  await call('post', '/monitors').send(input).expect(201)
})
it('limits concurrent quick checks per account and shares the server slot limit', async () => {
  let release
  const pending = new Promise((resolve) => {
    release = resolve
  })
  const runner = scheduler(config, { probe: () => pending })
  const target = pastedTarget(url, config)
  const running = Array.from({ length: 5 }, (_, i) => runner.quick(String(i), target, {}))
  try {
    await expect(runner.quick('0', target, {})).rejects.toMatchObject({ status: 409 })
    await expect(runner.quick('5', target, {})).rejects.toMatchObject({ status: 409 })
  } finally {
    release(good)
    await Promise.all(running)
    await runner.stop()
  }
})

// These tests use isolated monitors and real MongoDB writes. The probes wait on
// promises so ordering is observable without depending on machine speed.
async function dueMonitors(count) {
  const { call } = agent()
  const ids = []
  for (let i = 0; i < count; i++) {
    const response = await call('post', '/monitors')
      .send({ name: 'Monitor ' + i, targetId: publicTarget(preset).id })
      .expect(201)
    const id = response.body.data._id
    await Monitor.updateOne({ _id: id }, { nextCheckAt: new Date(i) })
    ids.push(id)
  }
  return ids
}

it('starts the sixth due monitor when one slot frees even if the others are still busy', async () => {
  const ids = await dueMonitors(6)
  const gates = ids.map(() => Promise.withResolvers())
  const started = []
  const runner = scheduler(config, {
    probe: async (m) => {
      const id = String(m._id)
      started.push(id)
      await gates[ids.indexOf(id)].promise
      return good
    },
  })
  const scan = runner.tick()
  try {
    await vi.waitFor(() => expect(started).toHaveLength(5), { timeout: 3000 })
    expect(started).not.toContain(ids[5])
    gates[1].resolve()
    await vi.waitFor(() => expect(started).toContain(ids[5]), { timeout: 3000 })
    expect(await Check.countDocuments()).toBe(1)
    await runner.tick()
    expect(started).toHaveLength(6)
  } finally {
    gates.forEach((gate) => gate.resolve())
    await scan
    await runner.stop()
  }
  expect(await Check.countDocuments()).toBe(6)
  expect(await Check.distinct('monitorId')).toHaveLength(6)
}, 15000)

it('limits one scan to 50 due monitors across accounts and defers the rest to the next scan', async () => {
  const owners = Array.from({ length: 6 }, () => new Types.ObjectId())
  const rows = await Monitor.insertMany(
    Array.from({ length: 51 }, (_, i) => ({
      ...defaults,
      name: 'Queued ' + i,
      userId: owners[Math.floor(i / 10)],
      targetId: publicTarget(preset).id,
      endpoint: preset,
      nextCheckAt: new Date(i),
    })),
  )
  const scans = vi.spyOn(Monitor, 'find')
  await Promise.all([jobs.tick(), jobs.tick()])
  expect(scans).toHaveBeenCalledTimes(1)
  expect(await Check.countDocuments()).toBe(50)
  expect(await Check.countDocuments({ monitorId: rows[50]._id })).toBe(0)
  await jobs.tick()
  expect(await Check.distinct('monitorId')).toHaveLength(51)
  expect(probe).toHaveBeenCalledTimes(51)
}, 20000)

it('rechecks the queued monitor after a pause and still runs the next one', async () => {
  const ids = await dueMonitors(7)
  const hold = Promise.withResolvers()
  const started = []
  const runner = scheduler(config, {
    probe: async (m) => {
      started.push(String(m._id))
      await hold.promise
      return good
    },
  })
  const scan = runner.tick()
  try {
    await vi.waitFor(() => expect(started).toHaveLength(5), { timeout: 3000 })
    await agent(runner)
      .call('patch', '/monitors/' + ids[5] + '/pause')
      .expect(200)
  } finally {
    hold.resolve()
    await scan
    await runner.stop()
  }
  expect(started).toHaveLength(6)
  expect(started).not.toContain(ids[5])
  expect(started).toContain(ids[6])
  expect(await Check.countDocuments({ monitorId: ids[5] })).toBe(0)
}, 15000)

it('uses a slot released by Quick Check to serve a waiting scheduled check', async () => {
  const [id] = await dueMonitors(1)
  const target = pastedTarget(url, config)
  const gates = Array.from({ length: 5 }, () => Promise.withResolvers())
  const runner = scheduler(config, {
    probe: async (m) => {
      if (!m._id) await gates[Number(m.userId)].promise
      return good
    },
  })
  const quickCalls = gates.map((_, i) => runner.quick(String(i), target, {}))
  const scan = runner.tick()
  try {
    await expect(runner.quick('6', target, {})).rejects.toMatchObject({ status: 409 })
    // Let the due query finish while all five slots are occupied.
    await new Promise((resolve) => setTimeout(resolve, 120))
    gates[0].resolve()
    await scan
    expect(await Check.countDocuments({ monitorId: id, source: 'scheduled' })).toBe(1)
  } finally {
    gates.forEach((gate) => gate.resolve())
    await Promise.all([...quickCalls, scan])
    await runner.stop()
  }
}, 12000)

it('drains active checks on stop, skips queued work and resumes only overdue monitors after restart', async () => {
  const ids = await dueMonitors(6)
  const hold = Promise.withResolvers()
  let finished = false
  const slow = vi.fn(async () => {
    await hold.promise
    return good
  })
  const runner = scheduler(config, { probe: slow })
  const scan = runner.tick()
  let shutdown
  try {
    await vi.waitFor(() => expect(slow).toHaveBeenCalledTimes(5), { timeout: 3000 })
    await agent(runner)
      .call('post', '/monitors/' + ids[0] + '/check')
      .expect(409)
    shutdown = runner.stop().then(() => {
      finished = true
    })
    await new Promise((resolve) => setTimeout(resolve, 120))
    expect(finished).toBe(false)
    await expect(runner.runOnce(ids[5])).rejects.toMatchObject({ status: 503 })
  } finally {
    hold.resolve()
    await scan
    await (shutdown ?? runner.stop())
  }
  expect(await Check.countDocuments()).toBe(5)
  expect(await Monitor.countDocuments({ nextCheckAt: { $gt: new Date() } })).toBe(5)
  const next = scheduler(config, { probe })
  try {
    await next.tick()
    expect(probe).toHaveBeenCalledTimes(1)
    expect(String(probe.mock.calls[0][0]._id)).toBe(ids[5])
    expect(await Check.countDocuments()).toBe(6)
  } finally {
    await next.stop()
  }
}, 15000)

it('rejects pasting the simulator as a public URL before dispatch', async () => {
  const { quick, call } = agent()
  const url = 'http://127.0.0.1:4100/demo/health'
  await quick({ url }).expect(400)
  await call('post', '/monitors').send({ name: 'Local', url }).expect(400)
  expect(probe).not.toHaveBeenCalled()
  expect(await Monitor.countDocuments()).toBe(0)
})
it('checks DNS again on saved manual and scheduled probes when the original public answer changes', async () => {
  const changeAnswer = resolveTo('93.184.216.34')
  const real = scheduler(config)
  try {
    const { call, quick } = agent(real)
    const saved = await call('post', '/monitors').send({ name: 'DNS lifecycle', url }).expect(201)
    const id = saved.body.data._id
    changeAnswer('192.0.2.1') // Reserved test range. The connector must reject it locally.
    await quick({ url }).expect(400)
    expect(await Check.countDocuments()).toBe(0)
    const failure = { ok: false, errorType: 'Destination blocked', statusCode: null }
    // Saved monitors retain the failed observation so the inability to check stays visible.
    await real.tick()
    expect(await Check.findOne({ monitorId: id, source: 'scheduled' }).lean()).toMatchObject(failure)
    const res = await call('post', '/monitors/' + id + '/check').expect(200)
    expect(res.body.data).toMatchObject({ ...failure, source: 'manual' })
    expect(await Check.countDocuments({ monitorId: id })).toBe(2)
    expect(await Incident.countDocuments()).toBe(0)
  } finally {
    await real.stop()
  }
})
it('skips revoked presets and disabled custom URLs on both manual and scheduled runs', async () => {
  resolveTo('93.184.216.34')
  const [presetId] = await dueMonitors(1)
  const custom = await agent().call('post', '/monitors').send({ name: 'Custom', url }).expect(201)
  const restricted = { ...config, allowPublicUrls: false, targets: new Map() }
  const runner = scheduler(restricted, { probe })
  try {
    const { call } = agent(runner, restricted)
    for (const id of [presetId, custom.body.data._id]) {
      await call('post', '/monitors/' + id + '/check').expect(409)
    }
    await runner.tick()
    expect(probe).not.toHaveBeenCalled()
    expect(await Check.countDocuments()).toBe(0)
  } finally {
    await runner.stop()
  }
})
it('keeps the Quick Check request limit after slots are released', async () => {
  const { quick } = agent()
  for (let n = 0; n < 10; n++) await quick({ url }).expect(200)
  const response = await quick({ url }).expect(429)
  expect(response.body.error.code).toBe('RATE_LIMIT')
  expect(probe).toHaveBeenCalledTimes(10)
})
it('retries an overdue check only after the 15-second failed-write cooldown', async () => {
  const [id] = await dueMonitors(1)
  const save = vi.fn().mockRejectedValueOnce(Error('test database error')).mockResolvedValueOnce({})
  const runner = scheduler(config, { probe, save })
  const start = Date.now()
  const now = vi.spyOn(Date, 'now').mockReturnValue(start)
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})
  try {
    await runner.tick()
    expect(log).toHaveBeenCalledWith('Scheduled check failed', 'Error')
    now.mockReturnValue(start + 14999)
    await runner.tick()
    expect(save).toHaveBeenCalledTimes(1)
    now.mockReturnValue(start + 15000)
    await runner.tick()
    expect(save).toHaveBeenCalledTimes(2)
    expect(String(save.mock.calls[1][0]._id)).toBe(id)
  } finally {
    now.mockRestore()
    log.mockRestore()
    await runner.stop()
  }
})
