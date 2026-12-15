import { Router } from 'express'
import mongoose from 'mongoose'
import { Monitor, Check, Incident, Pause } from '../models/index.js'
import {
  create,
  createFromUrl,
  defaults,
  edit,
  paging,
  range,
  validateId,
  validateThreshold,
} from '../validators/index.js'
import { pastedTarget, verifyDestination } from '../services/targets.js'
import { HttpError, requireItem } from '../utils/errors.js'

export const owned = (userId) => ({ userId, archivedAt: null })
export async function findOwned(userId, id) {
  return requireItem(await Monitor.findOne({ ...owned(userId), _id: validateId(id) }).lean())
}

export function monitorRoutes(config, jobs) {
  const router = Router()
  router.get('/', async (req, res) => {
    res.json({ data: await Monitor.find(owned(req.userId)).sort({ createdAt: -1 }).lean() })
  })
  router.post('/', async (req, res) => {
    const schema = req.body?.url !== undefined ? createFromUrl : create
    const { url, targetId, ...input } = schema.parse({ ...defaults, ...req.body })
    validateThreshold(input)
    const target = url ? pastedTarget(url, config) : config.targets.get(targetId)
    if (!target) throw new HttpError(400, 'Select an approved endpoint.')
    const userId = req.userId
    const data = await jobs.locked('create:' + userId, async () => {
      if ((await Monitor.countDocuments(owned(userId))) >= 10)
        throw new HttpError(409, 'Archive a monitor before adding another. The limit is 10.')
      if (url) {
        if (await Monitor.exists({ ...owned(userId), endpoint: target.url }))
          throw new HttpError(409, 'You already monitor this URL. Open it from Monitors.')
        await verifyDestination(target.url)
      }
      return Monitor.create({
        ...input,
        targetId: target.id,
        custom: !!target.custom,
        endpoint: target.url,
        userId,
      })
    })
    res.status(201).json({ data })
  })

  router.use('/:id', async (req, res, next) => {
    req.monitor = await findOwned(req.userId, req.params.id)
    next()
  })
  router.get('/:id', (req, res) => res.json({ data: req.monitor }))
  router.get('/:id/checks', async (req, res) => {
    const { page, limit } = paging.parse(req.query)
    const filter = {
      monitorId: req.monitor._id,
      checkedAt: range({ ...req.query, hours: req.query.hours ?? 720 }),
    }
    const [items, total] = await Promise.all([
      Check.find(filter)
        .sort({ checkedAt: -1, _id: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      Check.countDocuments(filter),
    ])
    res.json({ data: { items, page, limit, total } })
  })
  router.post('/:id/check', async (req, res) =>
    res.json({ data: await jobs.runOnce(req.params.id, req.userId) }),
  )

  function mutate(action) {
    return async (req, res) => {
      const { _id } = req.monitor
      const data = await jobs.locked(String(_id), () =>
        mongoose.connection.transaction(async (session) => {
          const m = requireItem(await Monitor.findOne({ ...owned(req.userId), _id }).session(session))
          if (action === 'delete') {
            const filter = { monitorId: _id }
            await Check.deleteMany(filter, { session })
            await Incident.deleteMany(filter, { session })
            await Pause.deleteMany(filter, { session })
            await m.deleteOne({ session })
            return { _id, deleted: true }
          }
          const now = new Date()
          if (action === 'edit') {
            const input = edit.parse(req.body)
            if (input.expectedStatus != null && input.expectedStatus !== m.expectedStatus) {
              if (m.incidentOpen)
                throw new HttpError(
                  409,
                  'Resolve the current incident before changing the expected status.',
                )
              m.set({
                failures: 0,
                successes: 0,
                failureStartedAt: null,
                status: m.enabled ? 'unknown' : 'paused',
              })
            }
            m.set(input)
            validateThreshold(m)
            if (m.enabled) m.nextCheckAt = now
          } else if (action === 'pause' && m.enabled) {
            await Pause.create([{ monitorId: _id, startedAt: now }], { session })
            m.set({ enabled: false, pausedAt: now, status: 'paused' })
          } else if (action === 'resume' && !m.enabled) {
            await Pause.updateOne({ monitorId: _id, endedAt: null }, { endedAt: now }, { session })
            m.set({
              enabled: true,
              pausedAt: null,
              nextCheckAt: now,
              successes: 0,
              status: m.incidentOpen ? 'down' : 'unknown',
            })
            if (!m.incidentOpen) m.set({ failures: 0, failureStartedAt: null })
          } else if (action === 'archive') {
            await Pause.updateOne({ monitorId: _id, endedAt: null }, { endedAt: now }, { session })
            m.set({ enabled: false, archivedAt: now, status: 'paused' })
          }
          await m.save({ session })
          return m.toObject()
        }),
      )
      res.json({ data })
    }
  }
  router.patch('/:id', mutate('edit'))
  router.patch('/:id/pause', mutate('pause'))
  router.patch('/:id/resume', mutate('resume'))
  router.delete('/:id', mutate('archive'))
  router.delete('/:id/permanent', mutate('delete'))
  return router
}
