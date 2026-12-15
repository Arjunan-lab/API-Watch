import mongoose from 'mongoose'
import { indicators } from '../services/githubStatus.js'
const { Schema, model } = mongoose
const requiredText = { type: String, required: true }
const ref = (model) => ({ type: Schema.Types.ObjectId, ref: model, required: true })
const user = new Schema(
  {
    name: { ...requiredText, trim: true, maxLength: 64 },
    email: { ...requiredText, lowercase: true, trim: true, unique: true },
    passwordHash: { ...requiredText, select: false },
  },
  { timestamps: true },
)

const monitor = new Schema(
  {
    name: { ...requiredText, trim: true, maxLength: 80 },
    userId: ref('User'),
    targetId: requiredText,
    custom: { type: Boolean, default: false },
    endpoint: requiredText,
    interval: { type: Number, required: true, min: 60, max: 3600 },
    timeoutMs: { type: Number, required: true, min: 1000, max: 10000 },
    slowThresholdMs: { type: Number, required: true, min: 1, max: 10000 },
    expectedStatus: { type: Number, required: true, min: 100, max: 599 },
    enabled: { type: Boolean, default: true },
    archivedAt: { type: Date, default: null },
    status: {
      type: String,
      enum: ['unknown', 'operational', 'unstable', 'degraded', 'down', 'recovering', 'paused'],
      default: 'unknown',
    },
    failures: { type: Number, default: 0 },
    successes: { type: Number, default: 0 },
    failureStartedAt: Date,
    incidentOpen: { type: Boolean, default: false },
    nextCheckAt: { type: Date, required: true, default: Date.now },
    lastManualAt: Date,
    lastCheckedAt: Date,
    lastLatencyMs: Number,
    lastStatusCode: Number,
    lastError: String,
    lastGithubIndicator: { type: String, enum: indicators },
    pausedAt: Date,
  },
  { timestamps: true },
)
monitor.index({ enabled: 1, nextCheckAt: 1 })
monitor.index({ userId: 1, archivedAt: 1 })

const check = new Schema({
  runId: { ...requiredText, unique: true },
  monitorId: ref('Monitor'),
  checkedAt: { type: Date, required: true, expires: 2592000 },
  statusCode: { type: Number, default: null },
  latencyMs: { type: Number, min: 0, required: true },
  ok: { type: Boolean, required: true },
  slow: Boolean,
  outcome: { ...requiredText, enum: ['success', 'slow', 'failure'] },
  githubIndicator: { type: String, enum: indicators },
  errorType: String,
  source: { ...requiredText, enum: ['manual', 'scheduled'] },
  status: requiredText,
})
// History sorts equal timestamps by ID. The histogram reads successful
// latencies from its index without loading each check document.
check.index({ monitorId: 1, checkedAt: -1, _id: -1 })
check.index({ monitorId: 1, ok: 1, checkedAt: -1, latencyMs: 1 })

const incident = new Schema({
  monitorId: ref('Monitor'),
  status: { ...requiredText, enum: ['open', 'resolved'] },
  startedAt: { type: Date, required: true },
  confirmedAt: { type: Date, required: true },
  resolvedAt: { type: Date, default: null },
  errorType: requiredText,
  failedChecks: { type: Number, required: true, min: 3 },
  lastFailureAt: Date,
})
incident.index({ monitorId: 1 }, { unique: true, partialFilterExpression: { status: 'open' } })
incident.index({ monitorId: 1, confirmedAt: -1 })
const pause = new Schema({
  monitorId: ref('Monitor'),
  startedAt: { type: Date, required: true },
  endedAt: { type: Date, default: null },
})
pause.index({ monitorId: 1, startedAt: -1 })
pause.index({ endedAt: 1 }, { expireAfterSeconds: 2592000 })
export const User = model('User', user),
  Monitor = model('Monitor', monitor),
  Check = model('CheckResult', check),
  Incident = model('Incident', incident),
  Pause = model('Pause', pause)

export async function connect(uri) {
  mongoose.set('bufferCommands', false)
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000, autoCreate: false, autoIndex: false })
  const hello = await mongoose.connection.db.admin().command({ hello: 1 })
  if (!hello.setName && hello.msg !== 'isdbgrid')
    throw Error('Transactions require a MongoDB replica set')
  // Build only after this connection is ready, including after an explicit reconnect.
  await Promise.all(
    [User, Monitor, Check, Incident, Pause].map(async (model) => {
      await model.init()
      await model.createIndexes()
    }),
  )
}
