import { beforeAll, afterAll, beforeEach, afterEach, it, expect, vi } from 'vitest'
import { randomUUID } from 'node:crypto'
import mongoose from 'mongoose'
import { Check, Incident, Monitor, connect } from '../src/models/index.js'
import { persist } from '../src/services/incident.service.js'
import { scheduler } from '../src/services/scheduler.service.js'

import { bootTestApp, registerUser } from './helpers.js'
let suite, config, api, token, id
const route = () => '/monitors/' + id
const call = (method, path) => api[method]('/api' + path).set('Authorization', 'Bearer ' + token)
const current = () => Monitor.findById(id).lean()
const incidents = () => Incident.find({ monitorId: id }).lean()
const count = () => Check.countDocuments({ monitorId: id })
const result = (type = 'failure') => ({
  runId: randomUUID(),
  checkedAt: new Date(),
  source: 'scheduled',
  ok: type !== 'failure',
  slow: type === 'slow',
  errorType: type === 'failure' ? 'Timeout' : null,
  latencyMs: type === 'slow' ? 1500 : 200,
  statusCode: type === 'failure' ? null : 200,
})
async function observe(type) {
  return persist(await current(), result(type))
}
async function fail(times = 3) {
  for (let n = 0; n < times; n++) await observe('failure')
}

beforeAll(async () => {
  suite = await bootTestApp()
  ;({ config, api } = suite)
  token = (await registerUser(api, 'incidents')).token
}, 180000)
beforeEach(async () => {
  const created = await call('post', '/monitors')
    .send({ name: 'Incident test', targetId: [...config.targets.keys()][0] })
    .expect(201)
  id = created.body.data._id
})
afterEach(async () => {
  vi.restoreAllMocks()
  await suite.reset()
})
afterAll(async () => {
  await suite?.stop()
}, 30000)

it('rolls the third failure back on an invalid incident and does not retry a permanent error', async () => {
  await fail(2)
  const before = await current()
  const invalid = new mongoose.Error.ValidationError()
  vi.spyOn(Incident, 'create').mockRejectedValueOnce(invalid)
  const txn = vi.spyOn(mongoose.connection, 'transaction')
  await expect(persist(before, result())).rejects.toBe(invalid)
  expect(txn).toHaveBeenCalledTimes(1)
  expect(await current()).toEqual(before)
  expect(await count()).toBe(2)
  expect(await incidents()).toHaveLength(0)
  await observe()
  expect(await count()).toBe(3)
  expect(await incidents()).toHaveLength(1)
})
it('does not retry a duplicate key error', async () => {
  const duplicate = Object.assign(new Error('duplicate key'), { code: 11000 })
  const txn = vi.spyOn(mongoose.connection, 'transaction').mockRejectedValue(duplicate)
  await expect(observe()).rejects.toBe(duplicate)
  expect(txn).toHaveBeenCalledTimes(1)
  expect(await count()).toBe(0)
})
it('bounds transient failures to three application attempts and leaves state unchanged', async () => {
  const failure = new mongoose.mongo.MongoNetworkError('connection interrupted')
  const txn = vi.spyOn(mongoose.connection, 'transaction').mockRejectedValue(failure)
  await expect(observe()).rejects.toBe(failure)
  expect(txn).toHaveBeenCalledTimes(3)
  expect(await count()).toBe(0)
  expect((await current()).failures).toBe(0)
})
it('replays the original run ID after a lost commit acknowledgement without duplicating the incident', async () => {
  await fail(2)
  const pending = result()
  const actual = mongoose.connection.transaction.bind(mongoose.connection)
  const error = new mongoose.mongo.MongoServerError({ message: 'simulated missing acknowledgement' })
  error.addErrorLabel('UnknownTransactionCommitResult')
  const txn = vi.spyOn(mongoose.connection, 'transaction').mockImplementationOnce(async (...args) => {
    await actual(...args)
    throw error
  })
  const saved = await persist(await current(), pending)
  expect(txn).toHaveBeenCalledTimes(2)
  expect(saved.runId).toBe(pending.runId)
  expect(await count()).toBe(3)
  expect(await incidents()).toMatchObject([{ failedChecks: 3, status: 'open' }])
})
it('reconstructs the missing record on a further failure and keeps the original confirmation', async () => {
  await fail()
  const [original] = await incidents()
  await observe('success')
  await Incident.deleteOne({ _id: original._id })
  await observe()
  expect(await incidents()).toMatchObject([
    {
      startedAt: original.startedAt,
      confirmedAt: original.confirmedAt,
      errorType: original.errorType,
      failedChecks: 4,
      status: 'open',
    },
  ])
  expect(await current()).toMatchObject({ incidentOpen: true, status: 'down', successes: 0 })
})
it('restores a missing record on the resolving check and preserves slow recovery measurements', async () => {
  await fail()
  const [original] = await incidents()
  expect(await observe('slow')).toMatchObject({ status: 'recovering', outcome: 'slow', latencyMs: 1500 })
  await Incident.deleteOne({ _id: original._id })
  const recovery = await observe('slow')
  expect(recovery).toMatchObject({ status: 'degraded', outcome: 'slow' })
  expect(await incidents()).toMatchObject([
    {
      status: 'resolved',
      confirmedAt: original.confirmedAt,
      resolvedAt: recovery.checkedAt,
      failedChecks: 3,
    },
  ])
  expect((await current()).incidentOpen).toBe(false)
})
it('restores an incorrect monitor flag from the open incident and preserves its ID', async () => {
  await fail()
  const [original] = await incidents()
  await Monitor.updateOne({ _id: id }, { incidentOpen: false, failureStartedAt: null })
  await observe()
  expect(await incidents()).toMatchObject([{ _id: original._id, failedChecks: 4 }])
  expect(await current()).toMatchObject({
    status: 'down',
    incidentOpen: true,
    failureStartedAt: original.startedAt,
  })
})
it('refuses to infer the confirmation time if an early failure is missing', async () => {
  await fail(4)
  const checks = await Check.find({ monitorId: id }).sort({ checkedAt: 1, _id: 1 })
  await Incident.deleteOne({ monitorId: id })
  await Check.deleteOne({ _id: checks[1]._id })
  await observe()
  expect(await incidents()).toHaveLength(0)
  expect(await current()).toMatchObject({ status: 'unstable', failures: 1 })
})
it('does not reopen a resolved incident when the monitor flag is stale', async () => {
  await fail()
  await observe('success')
  await observe('success')
  const [original] = await incidents()
  await Monitor.updateOne({ _id: id }, { incidentOpen: true, failureStartedAt: original.startedAt })
  await observe()
  expect(await incidents()).toMatchObject([
    { _id: original._id, status: 'resolved', resolvedAt: original.resolvedAt },
  ])
  expect(await current()).toMatchObject({ status: 'unstable', failures: 1, incidentOpen: false })
})
it('starts fresh confirmation when both the incident and its historical evidence are missing', async () => {
  await fail()
  await Incident.deleteOne({ monitorId: id })
  await Check.deleteMany({ monitorId: id })
  const first = await observe()
  expect(await current()).toMatchObject({
    status: 'unstable',
    incidentOpen: false,
    failures: 1,
    failureStartedAt: first.checkedAt,
  })
  expect(await incidents()).toHaveLength(0)
  await fail(2)
  expect(await incidents()).toMatchObject([
    { status: 'open', failedChecks: 3, startedAt: first.checkedAt },
  ])
})
it('keeps the incident through a pause during recovery and requires two fresh successes', async () => {
  await fail()
  const [original] = await incidents()
  await observe('success')
  await call('patch', route() + '/pause').expect(200)
  await call('post', route() + '/check').expect(409)
  await call('patch', route() + '/resume').expect(200)
  expect(await current()).toMatchObject({
    successes: 0,
    incidentOpen: true,
    status: 'down',
    failureStartedAt: original.startedAt,
  })
  expect((await observe('success')).status).toBe('recovering')
  expect((await observe('success')).status).toBe('operational')
  expect(await incidents()).toMatchObject([{ _id: original._id, status: 'resolved' }])
})
it('archives an unresolved incident without exposing it in active reports or claiming recovery', async () => {
  await fail()
  const [original] = await incidents()
  expect((await call('get', '/dashboard').expect(200)).body.data.openCount).toBe(1)
  await call('delete', route()).expect(200)
  expect((await current()).archivedAt).toBeTruthy()
  expect(await incidents()).toMatchObject([{ status: 'open', resolvedAt: null }])
  expect((await call('get', '/dashboard').expect(200)).body.data.openCount).toBe(0)
  expect((await call('get', '/incidents?status=open').expect(200)).body.data.total).toBe(0)
  await call('get', '/incidents/' + original._id).expect(404)
})
it('continues the same open incident after database reconnection and scheduler replacement', async () => {
  await fail()
  const [original] = await incidents()
  await mongoose.disconnect()
  await connect(config.MONGODB_URI)
  const fresh = scheduler(config, { probe: async () => result('success') })
  try {
    await Monitor.updateOne({ _id: id }, { nextCheckAt: new Date(0) })
    await fresh.tick()
    expect(await current()).toMatchObject({ status: 'recovering', successes: 1 })
    await Monitor.updateOne({ _id: id }, { nextCheckAt: new Date(0) })
    await fresh.tick()
    expect(await incidents()).toMatchObject([{ _id: original._id, status: 'resolved' }])
  } finally {
    await fresh.stop()
  }
}, 15000)
it('uses current state when two different observations race at the confirmation boundary', async () => {
  await fail(2)
  const before = await current()
  const a = result(),
    b = result()
  b.checkedAt = a.checkedAt
  await Promise.all([persist(before, a), persist(before, b)])
  expect(await count()).toBe(4)
  expect(await incidents()).toMatchObject([{ failedChecks: 4, status: 'open' }])
  expect((await current()).failures).toBe(4)
}, 15000)
