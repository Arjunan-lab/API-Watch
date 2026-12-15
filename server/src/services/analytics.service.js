import { Check, Incident, Pause } from '../models/index.js'

export function metrics(total, histogram, incidents) {
  const successes = histogram.reduce((n, row) => n + row.count, 0)
  const latency = histogram.reduce((n, row) => n + row.count * row._id, 0)
  let remaining = Math.ceil(successes * 0.95)
  let p95Ms = null
  for (const row of histogram) {
    if (!remaining) break
    if (row.count >= remaining) {
      p95Ms = row._id
      break
    }
    remaining -= row.count
  }
  const resolved = incidents.filter((i) => i.resolvedAt)
  return {
    total,
    successes,
    uptime: total ? (100 * successes) / total : null,
    meanMs: successes ? latency / successes : null,
    p95Ms,
    confirmed: incidents.length,
    resolved: resolved.length,
    mttrMs: resolved.length
      ? resolved.reduce((n, i) => n + (i.resolvedAt - i.startedAt), 0) / resolved.length
      : null,
  }
}

// Split each pause across just the buckets it touches. Tracking the covered
// end per monitor prevents overlaps from counting the same time twice.
function pauseDurations(monitors, pauses, start, end, step) {
  const coveredUntil = new Map(monitors.map((m) => [String(m._id), Math.max(+m.createdAt, start)]))
  const durations = new Map()
  for (const pause of pauses.sort((a, b) => a.startedAt - b.startedAt)) {
    const id = String(pause.monitorId)
    if (!coveredUntil.has(id)) continue
    let from = Math.max(+pause.startedAt, coveredUntil.get(id))
    const to = Math.min(end, +(pause.endedAt ?? end))
    if (from >= to) continue
    coveredUntil.set(id, to)
    while (from < to) {
      const bucket = Math.floor(from / step)
      const key = id + '/' + bucket
      const until = Math.min(to, (bucket + 1) * step)
      durations.set(key, (durations.get(key) ?? 0) + (until - from))
      from = until
    }
  }
  return durations
}

export async function analytics(monitors, window) {
  const ids = monitors.map((m) => m._id)
  const match = { monitorId: { $in: ids }, checkedAt: window }
  const start = +window.$gte,
    end = +window.$lte
  const length = end - start
  const step = length <= 3600000 ? 60000 : length <= 48 * 3600000 ? 3600000 : 86400000
  const [histogram, counts, incidents, pauses, samples] = await Promise.all([
    Check.aggregate([
      { $match: { ...match, ok: true } },
      { $group: { _id: '$latencyMs', count: { $sum: 1 } } },
      { $sort: { _id: 1 } },
    ]),
    Check.aggregate([
      { $match: match },
      {
        $group: {
          _id: {
            monitor: '$monitorId',
            bucket: { $floor: { $divide: [{ $subtract: ['$checkedAt', new Date(0)] }, step] } },
          },
          count: { $sum: 1 },
          successes: { $sum: { $cond: ['$ok', 1, 0] } },
          latency: { $sum: { $cond: ['$ok', '$latencyMs', 0] } },
        },
      },
    ]),
    Incident.find({ monitorId: { $in: ids }, confirmedAt: window })
      .select('startedAt resolvedAt')
      .lean(),
    Pause.find({
      monitorId: { $in: ids },
      startedAt: { $lte: window.$lte },
      $or: [{ endedAt: null }, { endedAt: { $gte: window.$gte } }],
    })
      .select('monitorId startedAt endedAt -_id')
      .lean(),
    Check.find({ ...match, ok: true })
      .sort({ checkedAt: -1 })
      .select('latencyMs checkedAt -_id')
      .limit(30)
      .lean(),
  ])
  const indexed = new Map(counts.map((c) => [String(c._id.monitor) + '/' + c._id.bucket, c]))
  const pausedByBucket = pauseDurations(monitors, pauses, start, end, step)
  const buckets = []
  for (let b = Math.floor(start / step); b <= Math.floor(end / step); b++) {
    const left = Math.max(start, b * step),
      right = Math.min(end, (b + 1) * step)
    let total = 0,
      successes = 0,
      latency = 0,
      pausedMs = 0,
      emptyMonitors = 0
    for (const m of monitors) {
      const begin = Math.max(left, +m.createdAt)
      if (begin > right) continue
      const key = String(m._id) + '/' + b
      const row = indexed.get(key)
      const paused = pausedByBucket.get(key) ?? 0
      pausedMs += paused
      if (!row && right - begin - paused >= m.interval * 1000) emptyMonitors++
      total += row?.count || 0
      successes += row?.successes || 0
      latency += row?.latency || 0
    }
    buckets.push({
      time: b * step,
      total,
      successes,
      meanMs: successes ? latency / successes : null,
      pausedMs,
      emptyMonitors,
    })
  }
  const total = buckets.reduce((n, b) => n + b.total, 0)
  return {
    ...metrics(total, histogram, incidents),
    step,
    buckets,
    samples: samples.reverse().map((row) => ({ time: +row.checkedAt, latencyMs: row.latencyMs })),
    pausedMs: buckets.reduce((n, b) => n + b.pausedMs, 0),
    emptyWindows: buckets.reduce((n, b) => n + b.emptyMonitors, 0),
  }
}
