import { Router } from 'express'
import { Monitor, Incident, Check } from '../models/index.js'
import { analytics } from '../services/analytics.service.js'
import { range, paging, validateId, incidentFilter } from '../validators/index.js'
import { requireItem } from '../utils/errors.js'
import { findOwned, owned } from './monitors.js'

async function scope(req) {
  return req.query.monitorId !== undefined
    ? [await findOwned(req.userId, req.query.monitorId)]
    : Monitor.find(owned(req.userId)).sort({ createdAt: -1 }).lean()
}
const match = (monitors) => ({ monitorId: { $in: monitors.map((m) => m._id) } })
export function reportRoutes() {
  const router = Router()
  router.get('/dashboard', async (req, res) => {
    const monitors = await scope(req)
    const filter = match(monitors)
    const [summary, incidents, openCount, rows] = await Promise.all([
      analytics(monitors, range(req.query)),
      Incident.find(filter).sort({ confirmedAt: -1 }).limit(4).lean(),
      Incident.countDocuments({ ...filter, status: 'open' }),
      Promise.all(
        monitors.map(async (m) => ({
          ...m,
          recent: (
            await Check.find({ monitorId: m._id })
              .sort({ checkedAt: -1 })
              .limit(30)
              .select('outcome checkedAt latencyMs statusCode -_id')
              .lean()
          ).reverse(),
        })),
      ),
    ])
    res.json({ data: { monitors: rows, summary, incidents, openCount } })
  })
  router.get('/analytics', async (req, res) =>
    res.json({ data: await analytics(await scope(req), range(req.query)) }),
  )
  router.get('/incidents', async (req, res) => {
    const filter = { ...match(await scope(req)), ...incidentFilter.parse(req.query) }
    const { page, limit } = paging.parse(req.query)
    const [items, total] = await Promise.all([
      Incident.find(filter)
        .sort({ confirmedAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      Incident.countDocuments(filter),
    ])
    res.json({ data: { items, total, page, limit } })
  })
  router.get('/incidents/:id', async (req, res) => {
    const filter = match(await Monitor.find(owned(req.userId)).select('_id').lean())
    res.json({
      data: requireItem(
        await Incident.findOne({ ...filter, _id: validateId(req.params.id) }).lean(),
        'Incident',
      ),
    })
  })
  return router
}
