import assert from 'node:assert/strict'
import mongoose from 'mongoose'
import { replica } from './mongo.js'
import { connect, Monitor, Check, Pause, Incident } from '../src/models/index.js'
import { analytics } from '../src/services/analytics.service.js'

// Only synthetic documents in a fresh, temporary database. No scheduler or outbound HTTP.
const day = 86_400_000
const end = Math.floor(Date.now() / 60000) * 60000
const start = end - 30 * day
const window = { $gte: new Date(start), $lte: new Date(end) }
const oid = () => new mongoose.Types.ObjectId()

async function seed() {
  const owners = Array.from({ length: 100 }, oid)
  const monitors = Array.from({ length: 1000 }, (_, i) => ({
    _id: oid(),
    name: 'Benchmark ' + i,
    userId: owners[Math.floor(i / 10)],
    targetId: 'fixture',
    endpoint: 'https://example.com/',
    enabled: true,
    archivedAt: null,
    createdAt: new Date(start - day),
    nextCheckAt: new Date(end),
    interval: 3600,
    timeoutMs: 5000,
    slowThresholdMs: 1000,
    expectedStatus: 200,
    status: 'operational',
  }))
  await Monitor.collection.insertMany(monitors)
  await Pause.collection.insertMany(
    monitors.map(({ _id }, i) => ({
      monitorId: _id,
      startedAt: new Date(start + (1 + (i % 28)) * day),
      endedAt: new Date(start + (1 + (i % 28)) * day + 900000),
    })),
  )
  await Incident.collection.insertMany(
    monitors.map(({ _id }) => ({
      monitorId: _id,
      startedAt: new Date(start + day),
      confirmedAt: new Date(start + day + 120000),
      resolvedAt: new Date(start + day + 300000),
      status: 'resolved',
      failedChecks: 3,
      errorType: 'Timeout',
    })),
  )
  for (let index = 0; index < monitors.length; index += 50) {
    const rows = []
    for (let i = index; i < index + 50; i++) {
      // Ten dense histories, plus sparse histories to exercise empty windows.
      const count = i < 10 ? 720 : 60
      for (let j = 0; j < count; j++) {
        const ok = j % 10 !== 0
        rows.push({
          monitorId: monitors[i]._id,
          runId: i + '-' + j,
          checkedAt: new Date(start + ((j + 0.5) * (end - start)) / count),
          ok,
          latencyMs: 50 + (j % 100),
          source: 'scheduled',
          slow: false,
          statusCode: ok ? 200 : 503,
          status: ok ? 'operational' : 'unstable',
          outcome: ok ? 'success' : 'failure',
        })
      }
    }
    await Check.collection.insertMany(rows)
  }
  return monitors
}
function describe(label, explain) {
  const cursor = explain.stages?.find((s) => s.$cursor)?.$cursor ?? explain
  const plan = cursor.queryPlanner.winningPlan
  const stats = cursor.executionStats
  const stages = new Set(),
    indexes = new Set()
  function visit(node) {
    if (!node || typeof node !== 'object') return
    if (node.stage) stages.add(node.stage)
    if (node.indexName) indexes.add(node.indexName)
    for (const v of Object.values(node)) visit(v)
  }
  visit(plan.queryPlan ?? plan)
  console.log(
    label,
    JSON.stringify({
      indexes: [...indexes],
      stages: [...stages],
      docs: stats.totalDocsExamined,
      keys: stats.totalKeysExamined,
    }),
  )
}
async function plans(account) {
  const monitorId = account[0]._id
  const ids = { $in: account.map((m) => m._id) }
  describe(
    'history',
    await Check.find({ monitorId, checkedAt: window })
      .sort({ checkedAt: -1, _id: -1 })
      .limit(50)
      .explain('executionStats'),
  )
  describe(
    'latency histogram',
    await Check.aggregate([
      { $match: { monitorId: ids, checkedAt: window, ok: true } },
      { $group: { _id: '$latencyMs', count: { $sum: 1 } } },
      { $sort: { _id: 1 } },
    ]).explain('executionStats'),
  )
  describe(
    'success samples',
    await Check.find({ monitorId: ids, checkedAt: window, ok: true })
      .sort({ checkedAt: -1 })
      .select('latencyMs checkedAt -_id')
      .limit(30)
      .explain('executionStats'),
  )
  describe(
    'incidents',
    await Incident.find({ monitorId: ids, confirmedAt: window })
      .select('startedAt resolvedAt')
      .explain('executionStats'),
  )
  describe(
    'pauses',
    await Pause.find({
      monitorId: ids,
      startedAt: { $lte: window.$lte },
      $or: [{ endedAt: null }, { endedAt: { $gte: window.$gte } }],
    }).explain('executionStats'),
  )
}
async function measure(label, monitors, expected) {
  const started = performance.now()
  const data = await analytics(monitors, window)
  const elapsed = Math.round(performance.now() - started)
  assert.equal(data.total, expected)
  assert.equal(data.successes, expected * 0.9)
  assert.equal(data.uptime, 90)
  assert.equal(data.samples.length, 30)
  assert.equal(data.resolved, monitors.length)
  assert.equal(data.mttrMs, 300000)
  assert.equal(data.pausedMs, monitors.length * 900000)
  console.log(
    label,
    JSON.stringify({
      elapsedMs: elapsed,
      total: data.total,
      successes: data.successes,
      pausedMs: data.pausedMs,
      emptyWindows: data.emptyWindows,
    }),
  )
}
const db = await replica()
try {
  await connect(db.getUri('apiwatch_benchmark'))
  const monitors = await seed()
  const account = monitors.slice(0, 10)
  await plans(account)
  await measure('one account', account, 7200)
  // The UI enforces account scope. This separate stress test invokes the service directly.
  await measure('1,000 synthetic monitors', monitors, 66600)
} finally {
  await mongoose.disconnect()
  await db.stop()
}
