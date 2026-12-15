import { useState, useEffect, useRef } from 'react'
import { ArrowRight, Eye, EyeOff, Mail, LockKeyhole, UserRound } from 'lucide-react'
import { useMutation } from '@tanstack/react-query'
import { request } from '../api'
import { Brand, ErrorText } from '../components/ui'

// Decorative isometric wire surface. It never represents check data.
function Signal() {
  const ref = useRef()
  useEffect(() => {
    const canvas = ref.current
    function draw() {
      const { width: w, height: h } = canvas.getBoundingClientRect()
      if (!w || !h) return
      const ratio = Math.min(2, window.devicePixelRatio)
      canvas.width = w * ratio
      canvas.height = h * ratio
      const ctx = canvas.getContext('2d')
      ctx.scale((w * ratio) / 820, (h * ratio) / 510)
      const hill = (x, y, a, b, s, t) => Math.exp(-(((x - a) / s) ** 2 + ((y - b) / t) ** 2))
      const point = (x, y) => {
        const z =
          305 * hill(x, y, 450, 43, 79, 20) +
          126 * hill(x, y, 241, 59, 106, 28) +
          173 * hill(x, y, 685, 27, 107, 22) +
          95 * hill(x, y, 80, 9, 131, 24) +
          86 * hill(x, y, 800, 84, 175, 22) +
          28 * Math.sin(0.011 * x + y * 0.069)
        return [x + (y - 44) * 3, 205 + y * 3.1 - z, z]
      }
      for (let y = 0; y <= 92; y++) {
        const line = []
        for (let x = -200; x <= 1030; x += 10) line.push(point(x, y))
        ctx.beginPath()
        for (const [x, v] of line) ctx.lineTo(x, v)
        ctx.lineTo(1200, 600)
        ctx.lineTo(-200, 600)
        ctx.closePath()
        ctx.fillStyle = '#0d1722'
        ctx.fill()
        for (let i = 1; i < line.length; i++) {
          const [x, v, z] = line[i]
          const hot = Math.max(0, Math.min(1, z / 290))
          const alpha = (0.2 + 0.72 * hot + 0.09 * Math.sin(y * 0.12)) * (y < 10 ? y / 10 : 1)
          ctx.strokeStyle = 'rgba(' + Math.round(31 + hot * 62) + ',236,182,' + alpha + ')'
          ctx.lineWidth = y % 5 === 0 ? 1.3 : 0.9
          ctx.beginPath()
          ctx.moveTo(x, v)
          ctx.lineTo(line[i - 1][0], line[i - 1][1])
          ctx.stroke()
          const above = point(i * 10 - 200, y - 1)
          ctx.strokeStyle = 'rgba(50,201,170,' + alpha * 0.6 + ')'
          ctx.beginPath()
          ctx.moveTo(x, v)
          ctx.lineTo(above[0], above[1])
          ctx.stroke()
          if (i % 3 === 0 && y % 5 === 0) {
            ctx.fillStyle = 'rgba(117,255,216,' + alpha + ')'
            ctx.fillRect(x - 1, v - 1, 2, 2)
          }
        }
      }
    }
    const obs = new ResizeObserver(draw)
    obs.observe(canvas)
    return () => obs.disconnect()
  }, [])
  return <canvas aria-hidden="true" ref={ref} />
}
export default function Login({ onAuth, expired }) {
  const [newUser, setNew] = useState(!expired && window.location.pathname === '/')
  const [show, toggle] = useState(false)
  const form = useMutation({
    mutationFn: (input) => request('/auth/' + (newUser ? 'register' : 'login'), 'POST', input),
    onSuccess: onAuth,
  })
  const change = () => {
    setNew(!newUser)
    form.reset()
    toggle(false)
  }
  return (
    <main className="auth">
      <section className="art">
        <Brand />
        <div className="intro">
          <h2>Detect. Diagnose. Recover.</h2>
          <p>Track API health, catch slow responses and follow incidents through recovery.</p>
        </div>
        <Signal />
      </section>
      <div className="access">
        <div>
          <div className="mobile-brand">
            <Brand />
          </div>
          <h1>{newUser ? 'Create your account' : 'Sign in to APIWatch'}</h1>
          <p>
            {expired && !newUser
              ? 'Your session expired. Sign in to continue.'
              : newUser
                ? 'Start monitoring your APIs.'
                : 'Open your monitoring workspace.'}
          </p>
          <form
            key={String(newUser)}
            onSubmit={(e) => {
              e.preventDefault()
              form.mutate(Object.fromEntries(new FormData(e.currentTarget)))
            }}
          >
            {newUser && (
              <label>
                Full name
                <span className="field">
                  <UserRound />
                  <input
                    name="name"
                    required
                    maxLength="64"
                    placeholder="Your name"
                    autoComplete="name"
                  />
                </span>
              </label>
            )}
            <label>
              Email address
              <span className="field">
                <Mail />
                <input
                  type="email"
                  required
                  name="email"
                  placeholder="you@company.com"
                  autoComplete="email"
                />
              </span>
            </label>
            <label>
              Password
              <span className="field">
                <LockKeyhole />
                <input
                  type={show ? 'text' : 'password'}
                  required
                  name="password"
                  minLength="8"
                  placeholder={newUser ? 'At least 8 characters' : 'Your password'}
                  autoComplete={newUser ? 'new-password' : 'current-password'}
                />
                <button
                  className="icon bare"
                  type="button"
                  aria-label={show ? 'Hide password' : 'Show password'}
                  onClick={() => toggle(!show)}
                >
                  {show ? <EyeOff /> : <Eye />}
                </button>
              </span>
            </label>
            <ErrorText error={form.error} />
            <button disabled={form.isPending} className="primary">
              {form.isPending ? 'Please wait…' : newUser ? 'Create account' : 'Sign in'}
              <ArrowRight />
            </button>
          </form>
          <div className="switch">
            {newUser ? 'Already have an account?' : 'New to APIWatch?'}{' '}
            <button disabled={form.isPending} className="bare" onClick={change}>
              {newUser ? 'Sign in' : 'Create account'}
            </button>
          </div>
        </div>
      </div>
    </main>
  )
}
