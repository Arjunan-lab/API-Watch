import express from 'express'
import cors from 'cors'
import helmet from 'helmet'
import { rateLimit } from 'express-rate-limit'
import mongoose from 'mongoose'
import { fileURLToPath } from 'node:url'
import { existsSync } from 'node:fs'
import { auth } from './middleware/auth.js'
import { monitorRoutes, owned } from './routes/monitors.js'
import { Monitor } from './models/index.js'
import { pastedTarget } from './services/targets.js'
import { reportRoutes } from './routes/reports.js'
import { handleError, HttpError } from './utils/errors.js'
import { mode, quickCheck, validateThreshold } from './validators/index.js'

const client = fileURLToPath(new URL('../../client/dist/', import.meta.url))
const limit = (amount, windowMs) =>
  rateLimit({
    limit: amount,
    windowMs,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: {
      error: { code: 'RATE_LIMIT', message: 'Too many requests. Wait a little and try again.' },
    },
  })

export function createApp(config, jobs, lab) {
  const app = express()
  const credentials = auth(config)
  // Trust only the nearest proxy on Render so client rate limits stay separate.
  if (config.NODE_ENV === 'production' && config.RENDER === 'true') app.set('trust proxy', 1)
  app.disable('x-powered-by')
  app.use(helmet({ contentSecurityPolicy: { directives: { upgradeInsecureRequests: null } } }))
  app.use(
    '/api',
    cors({ origin: config.CLIENT_ORIGIN }),
    express.json({ limit: '16kb' }),
    limit(300, 60000),
    (req, res, next) => {
      res.set('Cache-Control', 'no-store')
      next()
    },
  )
  app.get('/api/health', async (req, res) => {
    try {
      if (mongoose.connection.readyState !== 1) throw Error()
      await mongoose.connection.db.command({ ping: 1 }, { timeoutMS: 2000 })
      res.json({ data: { status: 'ready' } })
    } catch {
      throw new HttpError(503, 'Database unavailable.')
    }
  })
  app.use('/api/auth', limit(20, 15 * 60000))
  app.post('/api/auth/register', credentials.register)
  app.post('/api/auth/login', credentials.login)
  app.use('/api', credentials.verify)
  app.get('/api/settings', (req, res) =>
    res.json({
      data: {
        targets: [...config.targets.values()],
        demo: config.demo,
        allowPublicUrls: config.allowPublicUrls,
      },
    }),
  )
  app.post('/api/quick-check', limit(10, 60000), async (req, res) => {
    const { url, ...settings } = quickCheck.parse(req.body)
    validateThreshold(settings)
    const target = pastedTarget(url, config)
    const result = await jobs.quick(req.userId, target, settings)
    const existing = await Monitor.findOne({ ...owned(req.userId), endpoint: target.url })
      .select('_id')
      .lean()
    res.json({
      data: { url: target.url, ...settings, ...result, existingMonitorId: existing?._id ?? null },
    })
  })
  if (config.demo) {
    app.get('/api/lab', (req, res) => res.json({ data: { mode: lab.get(req.userId) } }))
    app.patch('/api/lab', (req, res) => {
      const input = mode.parse(req.body)
      lab.set(req.userId, input.mode)
      res.json({ data: input })
    })
  }
  app.use('/api/monitors', monitorRoutes(config, jobs))
  app.use('/api', reportRoutes())
  if (existsSync(client + 'index.html')) {
    app.use(express.static(client))
    app.get(/^(?!\/api(?:\/|$)).*/, (req, res) => res.sendFile(client + 'index.html'))
  }
  app.use((req, res, next) => next(new HttpError(404, 'Page not found.')))
  app.use(handleError)
  return app
}
