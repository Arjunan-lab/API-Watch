import { expect, it, beforeAll, afterAll, afterEach, vi } from 'vitest'
import { randomUUID } from 'node:crypto'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import jwt from 'jsonwebtoken'
import mongoose from 'mongoose'
import { connect, Monitor, Check, User, Incident } from '../src/models/index.js'
import { checkHttp } from '../src/services/healthCheck.service.js'
import { scheduler } from '../src/services/scheduler.service.js'
import { persist } from '../src/services/incident.service.js'
import { bootTestApp, registerUser, makeAgent } from './helpers.js'

let suite, lab, api, config, engine, first, second
const person = { name: 'Test owner', email: 'Signup@apiwatch.test', password: 'test passphrase' }
const call = (method, path, token = first.token) =>
  api[method]('/api' + path).set('Authorization', 'Bearer ' + token)
const read = (res) => res.body.data

beforeAll(async () => {
  suite = await bootTestApp({ demo: true })
  ;({ lab, api, config, jobs: engine } = suite)
  first = await registerUser(api, 'owner')
  second = await registerUser(api, 'second')
  lab.app.get('/redirect', (req, res) => res.redirect('/demo/health'))
}, 180000)
afterEach(async () => {
  vi.restoreAllMocks()
  lab.set(first.user.id, 'healthy')
  await suite.reset()
})
afterAll(async () => {
  await suite?.stop()
}, 30000)

async function labMonitor() {
  const monitor = read(
    await call('post', '/monitors').send({ name: 'Lab', targetId: 'lab' }).expect(201),
  )
  const id = monitor._id
  const path = '/monitors/' + id
  async function due(mode, state) {
    await call('patch', '/lab').send({ mode }).expect(200)
    await Monitor.updateOne({ _id: id }, { nextCheckAt: new Date(0) })
    await engine.tick()
    expect((await Monitor.findById(id)).status).toBe(state)
  }
  return { monitor, id, path, check: () => call('post', path + '/check'), due }
}
it('reports readiness, validates credentials, hides hashes and rejects expired tokens', async () => {
  await api.get('/api/health').expect(200)
  await api.get('/api/monitors').expect(401)
  await api
    .post('/api/auth/register')
    .send({ ...person, password: 'é'.repeat(37) })
    .expect(400)
  const first = read(await api.post('/api/auth/register').send(person).expect(201))
  expect(first.user.email).toBe(person.email.toLowerCase())
  expect(first.user.passwordHash).toBeUndefined()
  expect((await User.findById(first.user.id)).passwordHash).toBeUndefined()
  await api.post('/api/auth/register').send(person).expect(409)
  await api.post('/api/auth/login').send({ email: person.email, password: 'bad password' }).expect(401)
  await api.post('/api/auth/login').send({ email: person.email, password: person.password }).expect(200)
  const expired = jwt.sign({ sub: first.user.id }, config.JWT_SECRET, { expiresIn: -1 })
  await call('get', '/monitors', expired).expect(401)
}, 15000)
it('closes the database and exits when the API port is already in use', async () => {
  // A child process can safely exercise the real exit code. Its API port is
  // already bound by this suite's local HTTP simulator.
  const settings = {
    NODE_ENV: 'test',
    MONGODB_URI: config.MONGODB_URI,
    JWT_SECRET: randomUUID(),
    PORT: config.DEMO_PORT,
    APPROVED_ENDPOINTS: 'https://example.com/',
  }
  const script = `
    import { start } from './src/bootstrap.js'
    import mongoose from 'mongoose'
    await start(JSON.parse(process.env.TEST_SETTINGS), async () => {
      console.log('connection state', mongoose.connection.readyState)
    })
  `
  const child = promisify(execFile)(process.execPath, ['--input-type=module', '--eval', script], {
    cwd: new URL('../', import.meta.url),
    env: { ...process.env, TEST_SETTINGS: JSON.stringify(settings) },
    timeout: 15000,
    windowsHide: true,
  })
  await expect(child).rejects.toMatchObject({
    code: 1,
    killed: false,
    stdout: expect.stringContaining('connection state 0'),
    stderr: expect.stringContaining('EADDRINUSE'),
  })
}, 20000)
it('validates creation, scopes reads and edits, rejects counter changes', async () => {
  const input = { name: 'Lab', targetId: 'lab' }
  for (const invalid of [
    { interval: 1 },
    { targetId: 'wrong' },
    { endpoint: 'https://example.com/' },
    { expectedStatus: 302 },
    { userId: first.user.id },
  ])
    await call('post', '/monitors')
      .send({ ...input, ...invalid })
      .expect(400)
  const { monitor, id, path } = await labMonitor()
  expect(monitor.status).toBe('unknown')
  await call('patch', path).send({ failures: 99 }).expect(400)
  await call('patch', path).send({ name: 'My API' }).expect(200)
  for (const [action, suffix] of [
    ['get', ''],
    ['patch', ''],
    ['patch', '/pause'],
    ['post', '/check'],
    ['get', '/checks'],
    ['delete', ''],
  ])
    await call(action, path + suffix, second.token).expect(404)
  await call('get', '/analytics?monitorId=' + id, second.token).expect(404)
  expect(read(await call('get', '/dashboard')).summary.uptime).toBe(null)
})
it('makes a real manual request and enforces cooldown and due times', async () => {
  const { check } = await labMonitor()
  const result = read(await check().expect(200))
  expect(result).toMatchObject({ status: 'operational', statusCode: 200, source: 'manual' })
  expect(result.body).toBeUndefined()
  await check().expect(429)
  await engine.tick()
  expect(await Check.countDocuments()).toBe(1)
})
it('handles slow, timeout, isolated 503 and blocked redirect over HTTP', async () => {
  const { monitor } = await labMonitor()
  const m = { ...monitor, userId: first.user.id }
  lab.set(m.userId, 'slow')
  expect(await checkHttp(m, config)).toMatchObject({ statusCode: 200, slow: true, ok: true })
  lab.set(m.userId, 'timeout')
  expect(await checkHttp({ ...m, timeoutMs: 1000 }, config)).toMatchObject({
    statusCode: null,
    errorType: 'Timeout',
  })
  lab.set(m.userId, 'unavailable')
  expect((await checkHttp(m, config)).statusCode).toBe(503)
  expect((await checkHttp({ ...m, userId: second.user.id }, config)).statusCode).toBe(200)
  const target = { id: 'lab', url: m.endpoint.replace('/demo/health', '/redirect') }
  expect(
    await checkHttp(
      { ...m, endpoint: target.url, expectedStatus: 302 },
      { targets: new Map([['lab', target]]) },
    ),
  ).toMatchObject({ ok: false, statusCode: 302 })
}, 12000)
it('schedules real failures, enforces one open incident and resolves on two successes', async () => {
  const { id, path, check, due } = await labMonitor()
  await check().expect(200)
  await due('error', 'unstable')
  const startedAt = (await Monitor.findById(id)).failureStartedAt
  await due('error', 'unstable')
  expect(await Incident.countDocuments()).toBe(0)
  await due('error', 'down')
  const incident = await Incident.findOne().lean()
  const incidentId = incident._id
  expect(incident.startedAt).toEqual(startedAt)
  const { _id, ...duplicate } = incident
  await expect(Incident.create(duplicate)).rejects.toMatchObject({ code: 11000 })
  await due('healthy', 'recovering')
  await due('error', 'down')
  await call('patch', path + '/pause').expect(200)
  await check().expect(409)
  await call('patch', path + '/resume').expect(200)
  await due('healthy', 'recovering')
  await due('healthy', 'operational')
  expect(await Incident.countDocuments()).toBe(1)
  expect(read(await call('get', '/incidents/' + incidentId))).toMatchObject({
    status: 'resolved',
    failedChecks: 4,
  })
  await call('get', '/incidents/' + incidentId, second.token).expect(404)
  expect(read(await call('get', '/incidents', second.token)).total).toBe(0)
  const report = read(await call('get', '/dashboard')).summary
  expect(report).toMatchObject({ total: 8, successes: 4, uptime: 50, confirmed: 1, resolved: 1 })
  expect(report.mttrMs).toBeGreaterThan(0)
  expect(read(await call('get', path + '/checks?page=2&limit=3')).items).toHaveLength(3)
}, 20000)
it('commits a run only once and preserves the due time across reconnection', async () => {
  const { id } = await labMonitor()
  const m = await Monitor.findById(id).lean()
  const obs = {
    ok: true,
    statusCode: 200,
    latencyMs: 80,
    slow: false,
    checkedAt: new Date(),
    source: 'scheduled',
    runId: randomUUID(),
  }
  await persist(m, obs)
  await persist(m, obs)
  expect(await Check.countDocuments({ runId: obs.runId })).toBe(1)
  const saved = await Monitor.findById(id)
  await mongoose.disconnect()
  try {
    await api.get('/api/health').expect(503)
  } finally {
    await connect(config.MONGODB_URI)
  }
  expect((await Monitor.findById(id)).nextCheckAt).toEqual(saved.nextCheckAt)
}, 15000)
it('locks edits against checks, releases after rejection, archives without deleting history', async () => {
  const { id, path, check, due } = await labMonitor()
  await due('error', 'unstable')
  await due('error', 'unstable')
  await due('error', 'down')
  await engine.locked(id, async () => {
    await check().expect(409)
    await call('patch', path + '/pause').expect(409)
  })
  await expect(
    engine.locked(id, async () => {
      throw Error('test')
    }),
  ).rejects.toThrow()
  await call('patch', path + '/pause').expect(200)
  await Monitor.updateOne({ _id: id }, { nextCheckAt: new Date(0) })
  await engine.tick()
  await call('delete', path).expect(200)
  await engine.tick()
  await call('get', path).expect(404)
  expect(await Check.countDocuments()).toBe(3)
  expect(await Incident.countDocuments()).toBe(1)
  expect(read(await call('get', '/monitors'))).toHaveLength(0)
})
it('reserves five slots, prevents overlap and recovers from a failed write', async () => {
  const ids = []
  for (let n = 0; n < 10; n++)
    ids.push(
      read(
        await call('post', '/monitors')
          .send({ name: 'Probe ' + n, targetId: 'lab' })
          .expect(201),
      )._id,
    )
  await call('post', '/monitors').send({ name: 'Excess', targetId: 'lab' }).expect(409)
  let release,
    announce,
    runs = 0
  const ready = new Promise((resolve) => {
    announce = resolve
  })
  const barrier = new Promise((resolve) => {
    release = resolve
  })
  const jobs = scheduler(config, {
    probe: async () => {
      if (++runs === 5) announce()
      await barrier
      return {}
    },
    save: async () => {
      throw Error('test write failure')
    },
  })
  const scan = jobs.tick()
  await ready
  try {
    await expect(jobs.runOnce(ids[0], first.user.id)).rejects.toMatchObject({ status: 409 })
    release()
    await scan
    expect(runs).toBe(5)
    await jobs.tick()
    expect(runs).toBe(10)
  } finally {
    release()
    await scan
    await jobs.stop()
  }
}, 12000)

it('keeps the expected status fixed during an incident and resets the streak after resolution', async () => {
  const { path, due } = await labMonitor()
  await due('error', 'unstable')
  await due('error', 'unstable')
  await due('error', 'down')
  const edit = () => call('patch', path).send({ expectedStatus: 204 })
  expect((await edit().expect(409)).body.error.message).toMatch(/Resolve/)
  expect(read(await call('get', path))).toMatchObject({
    expectedStatus: 200,
    incidentOpen: true,
    failures: 3,
  })
  await due('healthy', 'recovering')
  await edit().expect(409)
  await due('healthy', 'operational')
  expect(read(await edit().expect(200))).toMatchObject({
    expectedStatus: 204,
    status: 'unknown',
    failures: 0,
    successes: 0,
    failureStartedAt: null,
  })
})
it('rejects expired, invalid or missing credentials and issues one-hour sessions', async () => {
  const { exp, iat } = jwt.decode(first.token)
  expect(exp - iat).toBe(3600)
  const subject = { sub: first.user.id }
  for (const header of [
    'Basic invalid',
    'Bearer',
    'Bearer ' + jwt.sign(subject, randomUUID()),
    'Bearer ' + jwt.sign(subject, null, { algorithm: 'none' }),
    'Bearer ' + jwt.sign(subject, config.JWT_SECRET, { expiresIn: -1 }),
  ]) {
    const res = await api.get('/api/monitors').set('Authorization', header).expect(401)
    expect(res.body.error.code).toBe('UNAUTHORIZED')
  }
})
it('limits authentication requests independently of other routes', async () => {
  const isolated = makeAgent(config, engine, first.token, lab)
  const submit = () =>
    isolated.api
      .post('/api/auth/login')
      .send({ email: 'absent@apiwatch.test', password: 'test passphrase' })
  for (let n = 0; n < 20; n++) await submit().expect(401)
  const limited = await submit().expect(429)
  expect(limited.body.error.code).toBe('RATE_LIMIT')
  expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0)
  await isolated.call('get', '/monitors').expect(200)
})
it('keeps unknown API paths JSON and grants no cross-origin access to an unrelated origin', async () => {
  const origin = 'https://other.example'
  const res = await call('get', '/unknown').set('Origin', origin).expect(404)
  expect(res.body.error.code).toBe('NOT_FOUND')
  expect(res.headers['access-control-allow-origin']).not.toBe(origin)
  expect(res.headers['access-control-allow-credentials']).toBeUndefined()
  const allowed = await call('get', '/monitors').set('Origin', config.CLIENT_ORIGIN).expect(200)
  expect(allowed.headers['access-control-allow-origin']).toBe(config.CLIENT_ORIGIN)
})
