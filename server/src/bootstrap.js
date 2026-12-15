import mongoose from 'mongoose'
import { readConfig } from './config/env.js'
import { connect } from './models/index.js'
import { createApp } from './app.js'
import { scheduler } from './services/scheduler.service.js'
import { createLab } from './services/lab.service.js'

export function listen(app, port, host = '127.0.0.1') {
  return new Promise((resolve, reject) => {
    const server = app.listen(port, host, (err) => (err ? reject(err) : resolve(server)))
  })
}
const close = (server) => (server ? new Promise((resolve) => server.close(resolve)) : Promise.resolve())
export async function start(env, cleanup = async () => {}) {
  let jobs,
    api,
    simulator,
    stopping = false
  async function stop() {
    if (stopping) return
    stopping = true
    await Promise.all([close(api), jobs?.stop()])
    await close(simulator)
    await mongoose.disconnect()
    await cleanup()
  }
  try {
    const cfg = readConfig(env)
    await connect(cfg.MONGODB_URI)
    const lab = createLab()
    jobs = scheduler(cfg)
    if (cfg.demo) simulator = await listen(lab.app, cfg.DEMO_PORT)
    api = await listen(createApp(cfg, jobs, lab), cfg.PORT, cfg.HOST)
    jobs.start()
    process.once('SIGINT', stop)
    process.once('SIGTERM', stop)
    console.log('APIWatch ready at http://' + cfg.HOST + ':' + cfg.PORT)
    return stop
  } catch (e) {
    console.error(
      'Startup failed:',
      e.name,
      e.code || '',
      e.message.startsWith('Invalid settings for')
        ? e.message
        : 'Check MongoDB replica set availability, endpoint settings and ports.',
    )
    await stop()
    process.exitCode = 1
  }
}
