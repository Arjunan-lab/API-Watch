import { useState, useEffect } from 'react'
import { Link } from 'react-router-dom'
import { Play, Pause, Pencil, Archive, RefreshCw, Zap, Trash2 } from 'lucide-react'
import { useWrite } from '../api'
import { Status, Modal, ErrorText, ms, stamp } from './ui'

const fields = [
  ['Interval (seconds)', 'interval', 60, 60, 3600],
  ['Expected status', 'expectedStatus', 200, 100, 599],
  ['Timeout (ms)', 'timeoutMs', 5000, 1000, 10000],
  ['Slow above (ms)', 'slowThresholdMs', 1000, 1, 10000],
]
export function QuickLink() {
  return (
    <Link className="quick-link textlink" to="/quick-check">
      <Zap />
      Quick Check
    </Link>
  )
}
export function MonitorEditor({ monitor: m, checked, targets, allowPublicUrls, onClose, onSaved }) {
  const save = useWrite()
  const [targetId, choose] = useState(
    targets.find((t) => t.id === 'lab')?.id ?? targets[0]?.id ?? 'custom',
  )
  const pasted = targetId === 'custom'
  return (
    <Modal
      title={m ? 'Edit monitor' : checked ? 'Continuous monitoring' : 'Add monitor'}
      onClose={onClose}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault()
          const body = Object.fromEntries(new FormData(e.currentTarget))
          if (checked) body.url = checked.url
          fields.forEach(([, key]) => (body[key] = Number(body[key])))
          save.mutate(
            { path: m ? '/monitors/' + m._id : '/monitors', method: m ? 'PATCH' : 'POST', body },
            { onSuccess: onSaved },
          )
        }}
      >
        <label>
          Monitor name
          <input
            name="name"
            required
            defaultValue={m?.name ?? (checked ? new URL(checked.url).hostname.slice(0, 80) : '')}
            maxLength="80"
            placeholder="Authentication API"
          />
        </label>
        {m || checked ? (
          <div className="fixed-endpoint">
            API URL<code>{m?.endpoint ?? checked.url}</code>
          </div>
        ) : (
          <>
            <label>
              Endpoint
              <select
                name={pasted ? undefined : 'targetId'}
                value={targetId}
                onChange={(e) => choose(e.target.value)}
              >
                {allowPublicUrls && <option value="custom">Paste a public HTTPS URL</option>}
                {targets.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.id === 'lab' ? 'Failure Lab · local endpoint' : t.url}
                  </option>
                ))}
              </select>
            </label>
            {pasted && (
              <label>
                API URL
                <input
                  type="url"
                  name="url"
                  maxLength={2048}
                  required
                  autoComplete="off"
                  placeholder="Paste a public HTTPS URL"
                />
                <small>Only use a public endpoint you may check. Leave out secrets and API keys.</small>
              </label>
            )}
          </>
        )}
        <div className="fields">
          {fields.map(([label, key, initial, min, max]) => (
            <label key={key}>
              {label}
              <input
                name={key}
                type="number"
                required
                min={min}
                max={max}
                defaultValue={
                  m?.[key] ?? checked?.[key] ?? (checked && key === 'interval' ? 300 : initial)
                }
              />
            </label>
          ))}
        </div>
        <p className="muted">
          APIWatch sends a GET request when monitoring starts. Three consecutive failures open an
          incident.
        </p>
        <ErrorText error={save.error} />
        <div className="actions">
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button className="primary" disabled={save.isPending}>
            {save.isPending
              ? 'Saving…'
              : m
                ? 'Save changes'
                : checked
                  ? 'Start monitoring'
                  : 'Add monitor'}
          </button>
        </div>
      </form>
    </Modal>
  )
}

export function RunCheck({ m, compact = false }) {
  const run = useWrite()
  const [cool, setCool] = useState(false)
  useEffect(() => {
    const left = new Date(m?.lastManualAt).getTime() + 2100 - Date.now()
    setCool(left > 0)
    if (left > 0) {
      const timer = setTimeout(() => setCool(false), left)
      return () => clearTimeout(timer)
    }
  }, [m?.lastManualAt])
  const label = run.isPending ? 'Checking…' : cool ? 'Wait 2s' : 'Run check'
  return (
    <div className="run">
      <button
        className={compact ? 'icon bare' : 'primary'}
        aria-label={compact ? 'Check ' + m.name : undefined}
        disabled={run.isPending || cool || !m.enabled}
        onClick={() => run.mutate({ path: '/monitors/' + m._id + '/check' })}
        title={m.enabled ? label : 'Resume this monitor to run checks'}
      >
        {run.isPending ? <RefreshCw className="spin" /> : <Play />}
        {!compact && label}
      </button>
      <ErrorText error={run.error} />
    </div>
  )
}

function DeleteMonitor({ m, onDeleted }) {
  const [confirm, setConfirm] = useState(false)
  const remove = useWrite()
  const close = (event) => {
    if (remove.isPending) return event.preventDefault()
    setConfirm(false)
  }
  return (
    <>
      <button
        type="button"
        className="danger delete-monitor"
        aria-label={'Delete ' + m.name}
        onClick={() => {
          remove.reset()
          setConfirm(true)
        }}
      >
        <Trash2 />
        Delete
      </button>
      {confirm && (
        <Modal title="Delete monitor?" onClose={close}>
          <p>
            Permanently delete <strong>{m.name}</strong> and all its checks, incidents and pause history?
            This cannot be undone.
          </p>
          <code className="delete-endpoint">{m.endpoint}</code>
          <ErrorText error={remove.error} />
          <div className="actions">
            <button type="button" disabled={remove.isPending} onClick={close}>
              Cancel
            </button>
            <button
              type="button"
              className="danger"
              disabled={remove.isPending}
              onClick={() =>
                remove.mutate(
                  { path: '/monitors/' + m._id + '/permanent', method: 'DELETE' },
                  {
                    onSuccess: () => {
                      setConfirm(false)
                      onDeleted?.()
                    },
                  },
                )
              }
            >
              {remove.isPending ? 'Deleting…' : 'Delete monitor'}
            </button>
          </div>
        </Modal>
      )}
    </>
  )
}

export function MonitorActions({ m, edit, onRemoved }) {
  const update = useWrite()
  const [confirm, setConfirm] = useState(false)
  const path = '/monitors/' + m._id
  return (
    <>
      <div className="actions">
        <button onClick={() => edit(m)}>
          <Pencil />
          Edit
        </button>
        <button
          onClick={() =>
            update.mutate({ path: path + (m.enabled ? '/pause' : '/resume'), method: 'PATCH' })
          }
          disabled={update.isPending}
        >
          {m.enabled ? (
            <>
              <Pause />
              Pause
            </>
          ) : (
            <>
              <Play />
              Resume
            </>
          )}
        </button>
        <button
          className="icon"
          title="Archive monitor"
          aria-label="Archive monitor"
          onClick={() => setConfirm(true)}
        >
          <Archive />
        </button>
        <DeleteMonitor m={m} onDeleted={onRemoved} />
        {m.enabled && <RunCheck m={m} />}
      </div>
      <ErrorText error={update.error} />
      {confirm && (
        <Modal title="Archive monitor?" onClose={() => setConfirm(false)}>
          <p>
            Checks for <strong>{m.name}</strong> will stop. The monitor and its history will disappear
            from this workspace. Archived incidents stay in MongoDB.
          </p>
          <div className="actions">
            <button onClick={() => setConfirm(false)}>Cancel</button>
            <button
              disabled={update.isPending}
              className="danger"
              onClick={() => update.mutate({ path, method: 'DELETE' }, { onSuccess: onRemoved })}
            >
              Archive monitor
            </button>
          </div>
          <ErrorText error={update.error} />
        </Modal>
      )}
    </>
  )
}
export function Strip({ recent = [] }) {
  return (
    <div
      className="strip"
      role="img"
      aria-label={
        recent.length + ' checks, ' + recent.filter((x) => x.outcome === 'failure').length + ' failed'
      }
    >
      {Array.from({ length: 30 }, (_, i) => {
        const r = recent[i - 30 + recent.length]
        return (
          <i
            key={i}
            className={r?.outcome}
            title={
              r
                ? stamp(r.checkedAt) +
                  ' · ' +
                  (r.statusCode ?? 'No status') +
                  ' · ' +
                  ms(r.latencyMs) +
                  ' · ' +
                  r.outcome
                : 'No observation'
            }
          />
        )
      })}
    </div>
  )
}
export function MonitorList({ monitors, deletable = false }) {
  return (
    <div className={deletable ? 'monitor-list deletable' : 'monitor-list'}>
      <div className="mon-row labels">
        <span>Monitor</span>
        <span>Status</span>
        <span>Last 30 checks</span>
        <span className="num">Latency</span>
        <span />
      </div>
      {monitors.map((m) => (
        <div key={m._id} className="mon-row">
          <Link to={'/monitors/' + m._id} className="identity">
            <strong>{m.name}</strong>
            <small>{m.targetId === 'lab' ? 'Failure Lab' : m.endpoint}</small>
          </Link>
          <Status value={m.status} />
          <Strip recent={m.recent} />
          <span className="num" title={stamp(m.lastCheckedAt)}>
            {ms(m.lastLatencyMs)}
          </span>
          {deletable ? (
            <div className="row-actions">
              <RunCheck m={m} compact />
              <DeleteMonitor m={m} />
            </div>
          ) : (
            <RunCheck m={m} compact />
          )}
        </div>
      ))}
    </div>
  )
}
