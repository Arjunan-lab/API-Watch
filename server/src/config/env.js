import { z } from 'zod'
import { publicTarget } from '../services/targets.js'

const port = z.coerce.number().int().min(1024).max(65535)
const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  HOST: z.enum(['127.0.0.1', '0.0.0.0']).default('127.0.0.1'),
  RENDER: z.string().optional(),
  PORT: port.default(4000),
  DEMO_PORT: port.default(4100),
  CLIENT_ORIGIN: z
    .url()
    .refine((s) => /^https?:/.test(s) && new URL(s).origin === s)
    .default('http://localhost:5173'),
  MONGODB_URI: z.string().regex(/^mongodb(\+srv)?:\/\/.+/),
  JWT_SECRET: z.string().trim().min(32),
  ENABLE_DEMO: z.enum(['true', 'false']).default('false'),
  ALLOW_PUBLIC_URLS: z.enum(['true', 'false']).default('false'),
  APPROVED_ENDPOINTS: z.string().default(''),
})
export function approvedTarget(str) {
  if (str.includes('?')) throw Error('Invalid approved endpoint')
  return publicTarget(str)
}
export function readConfig(env) {
  const onRender = env.NODE_ENV === 'production' && env.RENDER === 'true'
  const result = schema.safeParse({
    ...env,
    CLIENT_ORIGIN: env.CLIENT_ORIGIN ?? (onRender ? env.RENDER_EXTERNAL_URL : undefined),
  })
  if (!result.success)
    throw Error('Invalid settings for ' + result.error.issues.map((i) => i.path.join('.')).join(', '))
  const cfg = result.data
  const targets = new Map()
  for (const value of cfg.APPROVED_ENDPOINTS.split(',')
    .map((v) => v.trim())
    .filter(Boolean)) {
    const t = approvedTarget(value)
    targets.set(t.id, t)
  }
  const demo = cfg.ENABLE_DEMO === 'true'
  if (demo) {
    if (cfg.PORT === cfg.DEMO_PORT) throw Error('Use different API and demo ports')
    targets.set('lab', { id: 'lab', url: 'http://127.0.0.1:' + cfg.DEMO_PORT + '/demo/health' })
  }
  const allowPublicUrls = cfg.ALLOW_PUBLIC_URLS === 'true'
  if (!targets.size && !allowPublicUrls)
    throw Error('Configure APPROVED_ENDPOINTS, ALLOW_PUBLIC_URLS or ENABLE_DEMO')
  return { ...cfg, targets, demo, allowPublicUrls }
}
