import { randomUUID } from 'node:crypto'
import mongoose from 'mongoose'
import request from 'supertest'
import { replica } from '../scripts/mongo.js'
import { createApp } from '../src/app.js'
import { listen } from '../src/bootstrap.js'
import { readConfig } from '../src/config/env.js'
import { connect, Monitor, Check, Incident, Pause } from '../src/models/index.js'
import { createLab } from '../src/services/lab.service.js'
import { scheduler } from '../src/services/scheduler.service.js'

export function makeAgent(config, jobs, owner, lab) {
  const api = request(createApp(config, jobs, lab))
  const call = (method, path, token = owner) =>
    api[method]('/api' + path).set('Authorization', 'Bearer ' + token)
  return { api, call, quick: (body, token) => call('post', '/quick-check', token).send(body) }
}
export async function registerUser(api, name) {
  const response = await api
    .post('/api/auth/register')
    .send({ name, email: name + '@apiwatch.test', password: randomUUID() })
    .expect(201)
  return response.body.data
}

// Never inherit credentials, ports or a database URI from the development server.
export async function bootTestApp({ demo = false, publicUrls = false, probe } = {}) {
  const db = await replica()
  let server, jobs
  async function stop() {
    await jobs?.stop()
    if (server) await new Promise((resolve) => server.close(resolve))
    await mongoose.disconnect()
    await db.stop()
  }
  try {
    const lab = demo ? createLab() : undefined
    if (lab) server = await listen(lab.app, 0)
    const config = readConfig({
      NODE_ENV: 'test',
      JWT_SECRET: randomUUID(),
      MONGODB_URI: db.getUri('apiwatch_tests'),
      APPROVED_ENDPOINTS: demo ? '' : 'https://example.com/',
      ENABLE_DEMO: String(demo),
      DEMO_PORT: server?.address().port,
      ALLOW_PUBLIC_URLS: String(publicUrls),
    })
    await connect(config.MONGODB_URI)
    jobs = scheduler(config, { probe })
    const { api } = makeAgent(config, jobs, undefined, lab)
    async function reset() {
      // Leave test accounts and indexes intact while removing every observation.
      if (mongoose.connection.name !== 'apiwatch_tests')
        throw Error('Expected an isolated test database')
      await Promise.all([Check, Incident, Pause, Monitor].map((model) => model.deleteMany({})))
    }
    return { api, lab, config, jobs, reset, stop }
  } catch (e) {
    await stop()
    throw e
  }
}
