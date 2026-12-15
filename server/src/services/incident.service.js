import mongoose from 'mongoose'
import { setTimeout as wait } from 'node:timers/promises'
import { Check, Monitor, Incident } from '../models/index.js'

export function transition(state, check) {
  const failures = check.ok ? 0 : state.failures + 1
  const successes = check.ok ? state.successes + 1 : 0
  const action =
    !state.incidentOpen && failures >= 3
      ? 'open'
      : state.incidentOpen && successes >= 2
        ? 'resolve'
        : 'none'
  const incidentOpen = action === 'open' || (state.incidentOpen && action !== 'resolve')
  const status = incidentOpen
    ? check.ok
      ? 'recovering'
      : 'down'
    : !check.ok
      ? 'unstable'
      : check.slow
        ? 'degraded'
        : 'operational'
  const failureStartedAt = check.ok && !incidentOpen ? null : state.failureStartedAt || check.checkedAt
  return { failures, successes, action, incidentOpen, status, failureStartedAt }
}

// Use only the stored checks from this outage to reconstruct a missing record.
// The original confirmation is the third failure, even after a partial recovery.
async function recoverIncident(m, session) {
  if (!m.failureStartedAt || !m.lastCheckedAt) return null
  const monitorId = m._id
  const range = { monitorId, checkedAt: { $gte: m.failureStartedAt, $lte: m.lastCheckedAt } }
  const first = await Check.find(range)
    .sort({ checkedAt: 1, _id: 1 })
    .limit(3)
    .select('checkedAt ok status errorType')
    .session(session)
    .lean()
  if (
    first.length !== 3 ||
    +first[0].checkedAt !== +m.failureStartedAt ||
    first.some((c) => c.ok) ||
    first[0].status !== 'unstable' ||
    first[1].status !== 'unstable' ||
    first[2].status !== 'down' ||
    !first[2].errorType
  )
    return null

  // Do not reopen a previously resolved incident if only the flag was stale.
  if (
    await Incident.exists({ monitorId, startedAt: m.failureStartedAt, status: 'resolved' }).session(
      session,
    )
  )
    return null

  const failures = { ...range, ok: false }
  const failedChecks = await Check.countDocuments(failures).session(session)
  const last = await Check.findOne(failures)
    .sort({ checkedAt: -1 })
    .select('checkedAt')
    .session(session)
    .lean()
  return {
    monitorId,
    status: 'open',
    startedAt: m.failureStartedAt,
    confirmedAt: first[2].checkedAt,
    failedChecks,
    errorType: first[2].errorType,
    lastFailureAt: last.checkedAt,
  }
}

async function commit(monitorId, observation, session) {
  const prior = await Check.findOne({ runId: observation.runId }).session(session).lean()
  if (prior) {
    if (!prior.monitorId.equals(monitorId)) throw Error('Run ID belongs to another monitor')
    return { check: prior }
  }

  // Reread the streaks inside every transaction attempt.
  const filter = { _id: monitorId, enabled: true, archivedAt: null }
  const m = await Monitor.findOne(filter).session(session).lean()
  if (!m) throw Error('Monitor unavailable')
  const active = { monitorId, status: 'open' }
  const open = await Incident.findOne(active).select('startedAt').session(session).lean()
  let recovered, warning
  if (open) {
    if (!m.incidentOpen) {
      m.successes = 0
      warning = 'Restored open incident flag'
    }
    m.incidentOpen = true
    m.failureStartedAt = open.startedAt
  } else if (m.incidentOpen) {
    recovered = await recoverIncident(m, session)
    if (recovered) {
      warning = 'Rebuilt missing incident from checks'
    } else {
      // Expired or incomplete history cannot establish an outage timeline.
      Object.assign(m, { incidentOpen: false, failures: 0, successes: 0, failureStartedAt: null })
      warning = 'Missing incident history, restarted confirmation'
    }
  }

  const { action, ...next } = transition(m, observation)
  const { checkedAt, ok, statusCode, latencyMs, errorType, slow, source } = observation
  const patch = {
    ...next,
    lastCheckedAt: checkedAt,
    lastStatusCode: statusCode,
    lastLatencyMs: latencyMs,
    lastError: errorType,
    lastGithubIndicator: observation.githubIndicator ?? null,
    nextCheckAt: new Date(+checkedAt + m.interval * 1000),
  }
  if (source === 'manual') patch.lastManualAt = checkedAt

  // Contending writers conflict on this monitor before inserting an incident.
  // All three writes roll back together if any part of the transaction fails.
  const updated = await Monitor.updateOne(filter, { $set: patch }, { session })
  if (updated.matchedCount !== 1) throw Error('Monitor unavailable')
  const [result] = await Check.create(
    [
      {
        ...observation,
        monitorId,
        status: next.status,
        outcome: !ok ? 'failure' : slow ? 'slow' : 'success',
      },
    ],
    { session },
  )
  if (recovered) await Incident.create([recovered], { session })
  if (action === 'open') {
    await Incident.create(
      [
        {
          ...active,
          startedAt: next.failureStartedAt,
          confirmedAt: checkedAt,
          failedChecks: next.failures,
          errorType,
          lastFailureAt: checkedAt,
        },
      ],
      { session },
    )
  } else if (m.incidentOpen && (!ok || action === 'resolve')) {
    const change = ok
      ? { $set: { status: 'resolved', resolvedAt: checkedAt } }
      : { $inc: { failedChecks: 1 }, $set: { lastFailureAt: checkedAt } }
    const update = await Incident.updateOne(active, change, { session })
    if (update.matchedCount !== 1) throw Error('Open incident missing')
  }
  return { check: result.toObject(), warning }
}

function retryable(error) {
  if (error.code === 11000 || error instanceof mongoose.Error.ValidationError) return false
  return (
    error.hasErrorLabel?.('TransientTransactionError') ||
    error.hasErrorLabel?.('UnknownTransactionCommitResult') ||
    error.hasErrorLabel?.('RetryableWriteError') ||
    error instanceof mongoose.mongo.MongoNetworkError ||
    ['ECONNRESET', 'ETIMEDOUT', 'ECONNREFUSED', 'EPIPE'].includes(error.code)
  )
}

export async function persist(m, observation) {
  // Reuse the same run ID and timestamps if an acknowledgement was lost.
  for (let attempt = 0; ; attempt++) {
    try {
      const { check, warning } = await mongoose.connection.transaction(
        (session) => commit(m._id, observation, session),
        {
          readConcern: { level: 'snapshot' },
          writeConcern: { w: 'majority' },
        },
      )
      if (warning) console.warn(warning, String(m._id))
      return check
    } catch (error) {
      if (attempt === 2 || !retryable(error)) throw error
      console.warn('Retrying observation commit', error.name)
      await wait(100 * 2 ** attempt)
    }
  }
}
