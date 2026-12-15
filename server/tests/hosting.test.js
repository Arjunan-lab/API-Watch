import { expect, it } from 'vitest'
import { randomUUID } from 'node:crypto'
import { readConfig } from '../src/config/env.js'
import { createApp } from '../src/app.js'

const base = {
  NODE_ENV: 'production',
  MONGODB_URI: 'mongodb://127.0.0.1/apiwatch_test',
  JWT_SECRET: randomUUID(),
  APPROVED_ENDPOINTS: 'https://www.githubstatus.com/api/v2/status.json',
}

it('keeps local defaults private and rejects unknown bind addresses', () => {
  const cfg = readConfig(base)
  expect(cfg.HOST).toBe('127.0.0.1')
  expect(createApp(cfg, {}).get('trust proxy')).toBe(false)
  expect(() => readConfig({ ...base, HOST: 'unknown' })).toThrow(/HOST/)
})

it('uses Render port and HTTPS origin while keeping the simulator and arbitrary URLs off', () => {
  const env = {
    ...base,
    HOST: '0.0.0.0',
    PORT: '10000',
    RENDER: 'true',
    RENDER_EXTERNAL_URL: 'https://demo.onrender.com',
  }
  const cfg = readConfig(env)
  expect(cfg).toMatchObject({
    PORT: 10000,
    HOST: '0.0.0.0',
    CLIENT_ORIGIN: env.RENDER_EXTERNAL_URL,
    demo: false,
    allowPublicUrls: false,
  })
  expect(createApp(cfg, {}).get('trust proxy')).toBe(1)
  expect(readConfig({ ...env, CLIENT_ORIGIN: 'https://custom.example.com' }).CLIENT_ORIGIN)
    .toBe('https://custom.example.com')
})
