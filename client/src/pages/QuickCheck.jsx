import { useState, useRef } from 'react'
import { Link } from 'react-router-dom'
import { useMutation } from '@tanstack/react-query'
import { ArrowRight, ArrowUpLeft, Clock3, Plus, RefreshCw, Send, SlidersHorizontal } from 'lucide-react'
import { request, useSession } from '../api'
import { Head, Status, ErrorText, ms, stamp } from '../components/ui'

const examples = [
  ['Google API Discovery', 'https://discovery.googleapis.com/discovery/v1/apis'],
  ['AWS Price List', 'https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/index.json'],
  ['GitHub Status', 'https://www.githubstatus.com/api/v2/status.json'],
]
function explanation(r) {
  if (r.errorType === 'DNS failure')
    return 'The server could not find this domain. Check its spelling and try again.'
  if (r.errorType === 'Redirect blocked')
    return 'The endpoint redirected the request. Paste the final HTTPS URL to check it directly.'
  if (r.statusCode === null) return r.errorType + '. No HTTP response arrived from this endpoint.'
  if (!r.ok)
    return (
      r.errorType + '. Expected HTTP ' + r.expectedStatus + ' and received HTTP ' + r.statusCode + '.'
    )
  if (r.slow)
    return 'The status matched, but the response took longer than ' + ms(r.slowThresholdMs) + '.'
  return 'The endpoint returned the expected HTTP status within ' + ms(r.slowThresholdMs) + '.'
}
function CheckResult({ result: r, onTrack }) {
  return (
    <section className="panel quick-result">
      <div className="between">
        <h2>Check result</h2>
        <small>
          <Clock3 /> {stamp(r.checkedAt)}
        </small>
      </div>
      <dl className="quick-metrics">
        <div>
          <dt>Endpoint health</dt>
          <dd>
            <Status value={r.status} />
          </dd>
        </div>
        <div>
          <dt>HTTP status</dt>
          <dd>{r.statusCode ?? 'No response'}</dd>
        </div>
        <div>
          <dt>{r.statusCode === null ? 'Elapsed time' : 'Response time'}</dt>
          <dd>{ms(r.latencyMs)}</dd>
        </div>
      </dl>
      <p>{explanation(r)}</p>
      {r.githubIndicator !== undefined && (
        <p>
          GitHub incident level · <strong>{r.githubIndicator ?? 'Not reported'}</strong>
        </p>
      )}
      {r.existingMonitorId ? (
        <Link className="textlink" to={'/monitors/' + r.existingMonitorId}>
          View existing monitor <ArrowRight />
        </Link>
      ) : (
        r.errorType !== 'DNS failure' && (
          <button type="button" className="primary" onClick={() => onTrack(r)}>
            <Plus />
            Add to continuous monitoring
          </button>
        )
      )}
    </section>
  )
}

export default function QuickCheck({ cfg, onTrack }) {
  const { token } = useSession()
  const [url, setUrl] = useState('')
  const input = useRef(null)
  const check = useMutation({
    mutationFn: (body) => request('/quick-check', 'POST', body, token),
    retry: false,
    gcTime: 0,
  })
  const choices = cfg.allowPublicUrls
    ? examples
    : cfg.targets.filter((t) => t.id !== 'lab').map((t) => [new URL(t.url).hostname, t.url])
  const pending = check.isPending
  function submit(e) {
    e.preventDefault()
    const body = Object.fromEntries(new FormData(e.currentTarget))
    for (const key of ['expectedStatus', 'slowThresholdMs', 'timeoutMs']) body[key] = Number(body[key])
    check.mutate(body)
  }
  return (
    <>
      <Head
        title="Quick Check"
        sub="Test one API endpoint without saving it or changing your uptime history."
      />
      {!choices.length ? (
        <section className="panel">
          <h2>Public checks are disabled</h2>
          <p>Only the local Failure Lab is available on this server.</p>
          <Link to="/lab" className="textlink">
            Open Failure Lab <ArrowRight />
          </Link>
        </section>
      ) : (
        <div className="split quick-layout">
          <div className="quick-main">
            <form
              className="panel quick-form"
              onSubmit={submit}
              onChange={() => check.reset()}
              onInvalid={(e) => {
                const details = e.target.closest('details')
                if (details) details.open = true
              }}
            >
              <label htmlFor="api-url">API URL</label>
              <div className="quick-entry">
                <div className="quick-url">
                  <span>GET</span>
                  <input
                    id="api-url"
                    name="url"
                    ref={input}
                    type="url"
                    value={url}
                    required
                    maxLength={2048}
                    autoComplete="off"
                    spellCheck={false}
                    placeholder="Paste an HTTPS URL"
                    disabled={pending}
                    onChange={(e) => setUrl(e.target.value)}
                    aria-describedby="url-hint"
                  />
                </div>
                <button className="primary" disabled={pending}>
                  {pending ? (
                    <>
                      <RefreshCw className="spin" />
                      Checking…
                    </>
                  ) : (
                    <>
                      <Send />
                      Check health
                    </>
                  )}
                </button>
              </div>
              <small id="url-hint">
                {cfg.allowPublicUrls
                  ? 'Use a public HTTPS URL you have permission to check. Leave out keys and passwords.'
                  : 'Choose a listed HTTPS endpoint. Custom URLs are disabled.'}
              </small>
              <details>
                <summary>
                  <SlidersHorizontal /> Check settings
                </summary>
                <div className="quick-options">
                  <label>
                    Expected status
                    <input
                      disabled={pending}
                      name="expectedStatus"
                      type="number"
                      required
                      min="100"
                      max="599"
                      defaultValue="200"
                    />
                  </label>
                  <label>
                    Slow above (ms)
                    <input
                      disabled={pending}
                      name="slowThresholdMs"
                      type="number"
                      required
                      min="1"
                      max="9999"
                      defaultValue="1000"
                    />
                  </label>
                  <label>
                    Timeout (ms)
                    <input
                      disabled={pending}
                      name="timeoutMs"
                      type="number"
                      required
                      min="1000"
                      max="10000"
                      defaultValue="5000"
                    />
                  </label>
                </div>
                <small>
                  Redirects are blocked. The slow threshold must be shorter than the timeout.
                </small>
              </details>
              <ErrorText error={check.error} />
            </form>
            <div aria-live="polite" aria-atomic="true">
              {pending && <p role="status">Waiting for the endpoint to respond…</p>}
              {check.data && <CheckResult result={check.data} onTrack={onTrack} />}
            </div>
          </div>
          <section className="panel quick-examples">
            <h2>{cfg.allowPublicUrls ? 'Try an example' : 'Available endpoints'}</h2>
            <p>Select a URL, then click Check health.</p>
            {choices.map(([name, value]) => (
              <button
                type="button"
                key={value}
                disabled={pending}
                onClick={() => {
                  check.reset()
                  setUrl(value)
                  input.current.focus()
                }}
              >
                <span>
                  <strong>{name}</strong>
                  <code>{value}</code>
                </span>
                <ArrowUpLeft />
              </button>
            ))}
            <p>
              Each result describes this URL from your server. Other services from the same provider may
              have different availability.
            </p>
          </section>
        </div>
      )}
    </>
  )
}
