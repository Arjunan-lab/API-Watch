import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest'
import { randomUUID } from 'node:crypto'
import dns from 'node:dns'
import mongoose from 'mongoose'
import { Check, Incident, Monitor, Pause } from '../src/models/index.js'
import { analytics } from '../src/services/analytics.service.js'
import { bootTestApp, registerUser } from './helpers.js'

let suite, jobs, api, first, second, targetId
const call = (method, path, token = first) =>
  api[method]('/api' + path).set('Authorization', 'Bearer ' + token)
async function add(name, token = first) {
  const response = await call('post', '/monitors', token).send({ name, targetId }).expect(201)
  return response.body.data._id
}
beforeAll(async () => {
  suite = await bootTestApp({
    publicUrls: true,
    probe: async () => ({
      statusCode: 503,
      ok: false,
      slow: false,
      latencyMs: 50,
      errorType: 'Service unavailable',
    }),
  })
  ;({ api, jobs } = suite)
  targetId = [...suite.config.targets.keys()][0]
  first = (await registerUser(api, 'owner')).token
  second = (await registerUser(api, 'another')).token
}, 180000)
afterEach(async () => {
  vi.restoreAllMocks()
  await suite.reset()
})
afterAll(async () => {
  await suite?.stop()
}, 30000)

it('builds the 30-day TTL indexes and preserves incidents and archived monitor records', async () => {
  const ttl = async (model) =>
    (await model.collection.indexes()).filter((index) => index.expireAfterSeconds != null)
  expect(await ttl(Check)).toMatchObject([{ key: { checkedAt: 1 }, expireAfterSeconds: 30 * 86400 }])
  expect(await ttl(Pause)).toMatchObject([{ key: { endedAt: 1 }, expireAfterSeconds: 30 * 86400 }])
  expect(await ttl(Incident)).toEqual([])
  expect(await ttl(Monitor)).toEqual([])
})

it('rolls back all child deletions when deleting the parent fails, then permits a clean retry', async () => {
  const id = await add('Rollback')
  const path = '/monitors/' + id
  for (let i = 0; i < 3; i++) {
    await Monitor.updateOne({ _id: id }, { nextCheckAt: new Date(0) })
    await jobs.tick()
  }
  await call('patch', path + '/pause').expect(200)
  async function records() {
    return Promise.all([
      Monitor.findById(id).lean(),
      ...[Check, Incident, Pause].map((model) => model.find({ monitorId: id }).sort({ _id: 1 }).lean()),
    ])
  }
  const before = await records()
  expect(before.slice(1).map((rows) => rows.length)).toEqual([3, 1, 1])
  const lastStep = vi
    .spyOn(Monitor.prototype, 'deleteOne')
    .mockRejectedValueOnce(new Error('injected failure'))
  const response = await call('delete', path + '/permanent').expect(500)
  expect(response.body.error.code).toBe('INTERNAL_ERROR')
  expect(lastStep).toHaveBeenCalledOnce()
  expect(await records()).toEqual(before)
  await call('delete', path + '/permanent').expect(200)
  expect(await records()).toEqual([null, [], [], []])
}, 15000)

it('isolates list, detail, history, incidents and analytics across accounts', async () => {
  const mine = await add('First')
  const theirs = await add('Second', second)
  await jobs.tick()
  for (const [token, id, hidden] of [
    [first, mine, theirs],
    [second, theirs, mine],
  ]) {
    const result = await call('get', '/monitors', token).expect(200)
    expect(result.body.data.map((m) => m._id)).toEqual([id])
    expect((await call('get', '/analytics', token).expect(200)).body.data.total).toBe(1)
    for (const path of [
      '/monitors/' + hidden,
      '/monitors/' + hidden + '/checks',
      '/incidents?monitorId=' + hidden,
      '/analytics?monitorId=' + hidden,
      '/dashboard?monitorId=' + hidden,
    ]) {
      await call('get', path, token).expect(404)
    }
    await call('delete', '/monitors/' + hidden + '/permanent', token).expect(404)
  }
  expect(await Monitor.countDocuments()).toBe(2)
})
it('allows one new pasted URL in five competing requests for the last free monitor slot', async () => {
  for (let i = 0; i < 9; i++) await add('Preset ' + i)
  const original = dns.lookup
  vi.spyOn(dns, 'lookup').mockImplementation((host, options, callback) => {
    if (host !== 'fixture.example.com') return original(host, options, callback)
    queueMicrotask(() => callback(null, [{ family: 4, address: '93.184.216.34' }]))
  })
  const url = 'https://fixture.example.com/health'
  const responses = await Promise.all(
    Array.from({ length: 5 }, (_, i) => call('post', '/monitors').send({ name: 'Last ' + i, url })),
  )
  expect(responses.map((r) => r.status).sort()).toEqual([201, 409, 409, 409, 409])
  expect(await Monitor.countDocuments({ endpoint: url })).toBe(1)
  expect(await Monitor.countDocuments()).toBe(10)
  await call('post', '/monitors').send({ name: 'Excess', targetId }).expect(409)
}, 15000)

it('preserves stable history pages when 60 observations have the same timestamp', async () => {
  const monitorId = await add('History')
  const checkedAt = new Date(Date.now() - 60000)
  await Check.insertMany(
    Array.from({ length: 60 }, () => ({
      monitorId,
      runId: randomUUID(),
      checkedAt,
      ok: true,
      outcome: 'success',
      latencyMs: 100,
      statusCode: 200,
      source: 'scheduled',
      status: 'operational',
    })),
  )
  const page = async (n) =>
    (await call('get', '/monitors/' + monitorId + '/checks?limit=30&page=' + n).expect(200)).body.data
      .items
  const ordered = [...(await page(1)), ...(await page(2))].map((row) => row._id)
  expect(new Set(ordered).size).toBe(60)
  expect(ordered).toEqual([...ordered].sort().reverse())
  const plan = await Check.find({
    monitorId,
    checkedAt: { $gte: new Date(+checkedAt - 1000), $lte: new Date() },
  })
    .sort({ checkedAt: -1, _id: -1 })
    .limit(30)
    .explain('executionStats')
  expect(plan.executionStats.totalDocsExamined).toBeLessThanOrEqual(30)
})
it('clips pauses to the window and monitor lifetime, counts overlaps once, and isolates each monitor', async () => {
  const start = Math.floor(Date.now() / 60000) * 60000 - 3600000
  const at = (s) => new Date(start + s * 1000)
  const a = new mongoose.Types.ObjectId(),
    b = new mongoose.Types.ObjectId(),
    other = new mongoose.Types.ObjectId()
  const monitors = [
    { _id: a, interval: 60, createdAt: at(10) },
    { _id: b, interval: 60, createdAt: at(-500) },
  ]
  await Pause.insertMany([
    { monitorId: a, startedAt: at(-10), endedAt: at(35) },
    { monitorId: a, startedAt: at(25), endedAt: at(80) },
    { monitorId: b, startedAt: at(145), endedAt: null },
    { monitorId: other, startedAt: at(-10), endedAt: null },
  ])
  const report = await analytics(monitors, { $gte: at(0), $lte: at(185) })
  expect(report.buckets.map((b) => b.pausedMs)).toEqual([50000, 20000, 35000, 5000])
  expect(report.pausedMs).toBe(110000)
  expect(report.buckets.map((b) => b.emptyMonitors)).toEqual([1, 1, 1, 0])
  expect(report.emptyWindows).toBe(3)
  expect(report.uptime).toBeNull()
})
