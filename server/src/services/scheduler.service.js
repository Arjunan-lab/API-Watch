import { randomUUID } from 'node:crypto'
import { setTimeout as wait } from 'node:timers/promises'
import { Monitor } from '../models/index.js'
import { HttpError, requireItem } from '../utils/errors.js'
import { checkHttp } from './healthCheck.service.js'
import { blockedDestination, checkTarget } from './targets.js'
import { persist } from './incident.service.js'

const maxConcurrent = 5

export function scheduler(config, { probe = checkHttp, save = persist, scanMs = 5000 } = {}) {
  const locks = new Set()
  const backoff = new Map()
  let slotReady
  let concurrent = 0,
    stopping = false,
    timer,
    started = false,
    scanning = false
  async function locked(key, work) {
    if (stopping) throw new HttpError(503, 'Server is stopping.')
    if (locks.has(key))
      throw new HttpError(409, 'A check or update is in progress. Try again in a moment.')
    locks.add(key)
    try {
      return await work()
    } finally {
      locks.delete(key)
    }
  }
  async function withSlot(work) {
    if (concurrent >= maxConcurrent)
      throw new HttpError(409, 'All check slots are busy. Try again shortly.')
    concurrent++
    try {
      return await work()
    } finally {
      concurrent--
      // A slot may have been occupied by a manual or one-time check.
      slotReady?.resolve()
      slotReady = undefined
    }
  }
  async function quick(userId, target, settings) {
    return locked('quick:' + userId, () =>
      withSlot(async () => {
        const m = {
          ...settings,
          userId,
          targetId: target.id,
          custom: target.custom,
          endpoint: target.url,
        }
        checkTarget(m, config)
        const result = await probe(m, config)
        if (result.errorType === 'Destination blocked') throw blockedDestination()
        return {
          ...result,
          checkedAt: new Date(),
          status: result.ok ? (result.slow ? 'degraded' : 'operational') : 'failed',
        }
      }),
    )
  }
  async function runOnce(id, userId = null) {
    const manual = !!userId
    return locked(String(id), () =>
      withSlot(async () => {
        const m = await Monitor.findOne({
          _id: id,
          archivedAt: null,
          ...(manual ? { userId } : {}),
        }).lean()
        if (!manual && (!m?.enabled || m.nextCheckAt > new Date())) return
        requireItem(m)
        if (!m.enabled) throw new HttpError(409, 'Resume this monitor before running a check.')
        if (manual && m.lastManualAt && Date.now() - m.lastManualAt < 2000)
          throw new HttpError(429, 'Wait two seconds between checks.')
        checkTarget(m, config)
        const observation = await probe(m, config)
        const result = await save(m, {
          ...observation,
          source: manual ? 'manual' : 'scheduled',
          runId: randomUUID(),
          checkedAt: new Date(),
        })
        backoff.delete(String(id))
        return result
      }),
    )
  }
  async function tick() {
    if (scanning || stopping) return
    scanning = true
    try {
      const now = Date.now()
      for (const [id, until] of backoff) if (until <= now) backoff.delete(id)
      // Only monitor locks are ObjectIds. Quick checks and creation use account keys.
      // Skip locked or cooling-down IDs before limiting the batch. Apply the current
      // target policy here and recheck the stored URL under the lock in runOnce.
      const exclude = [...locks, ...backoff.keys()].filter((k) => /^[0-9a-f]{24}$/.test(k))
      const due = await Monitor.find({
        enabled: true,
        archivedAt: null,
        nextCheckAt: { $lte: new Date(now) },
        $or: [
          { targetId: { $in: [...config.targets.keys()] }, custom: { $ne: true } },
          ...(config.allowPublicUrls ? [{ custom: true }] : []),
        ],
        _id: { $nin: exclude },
      })
        .sort({ nextCheckAt: 1 })
        .select('_id')
        .limit(50)
        .lean()
      // Drain this bounded, ordered snapshot. Each worker can pick up another
      // monitor as soon as its previous observation has been committed.
      let cursor = 0
      async function worker() {
        while (!stopping && cursor < due.length) {
          if (concurrent >= maxConcurrent) {
            slotReady ??= Promise.withResolvers()
            await slotReady.promise
            continue
          }
          const id = String(due[cursor++]._id)
          if (locks.has(id)) continue
          try {
            await runOnce(id)
          } catch (e) {
            backoff.set(id, Date.now() + 15000)
            console.error('Scheduled check failed', e.name)
            // Retire this worker for the scan to bound failures during a DB outage.
            return
          }
        }
      }
      await Promise.allSettled(Array.from({ length: Math.min(maxConcurrent, due.length) }, worker))
    } catch (e) {
      console.error('Scheduler scan failed', e.name)
    } finally {
      scanning = false
      if (started && !stopping) timer = setTimeout(tick, scanMs)
    }
  }
  return {
    locked,
    quick,
    runOnce,
    tick,
    start() {
      if (!started && !stopping) {
        started = true
        void tick()
      }
    },
    async stop() {
      stopping = true
      clearTimeout(timer)
      while (scanning || locks.size) await wait(30)
    },
  }
}
