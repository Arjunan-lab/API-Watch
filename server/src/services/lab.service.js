import express from 'express'
export function createLab() {
  const modes = new Map()
  const get = (id) => modes.get(String(id)) || 'healthy'
  const set = (id, mode) => {
    if (mode === 'healthy') modes.delete(String(id))
    else modes.set(String(id), mode)
  }
  const app = express()
  app.disable('x-powered-by')
  app.get('/demo/health', (req, res) => {
    const mode = get(req.get('x-lab-user'))
    const send = () => res.status({ error: 500, unavailable: 503 }[mode] || 200).json({ status: mode })
    const delay = { slow: 2500, timeout: 6500 }[mode]
    if (!delay) return send()
    const timer = setTimeout(send, delay)
    res.once('close', () => clearTimeout(timer))
  })
  return { app, get, set }
}
