import { useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { useRead } from '../api'
import { Head, PanelTitle, Status, Result, Pager, stamp, elapsed } from '../components/ui'

export function IncidentList({ rows, monitors }) {
  if (!rows.length)
    return <p className="empty">No incidents to show. Three consecutive failures confirm an incident.</p>
  return (
    <div className="inc-list">
      {rows.map((i) => (
        <details key={i._id}>
          <summary>
            <div className="identity">
              <strong>{monitors.find((m) => m._id === i.monitorId)?.name || 'Monitor'}</strong>
              <small>
                {i.errorType} · {i.failedChecks} failed checks
              </small>
            </div>
            <div className="right">
              <Status value={i.status} />
              <small>{elapsed(i)}</small>
            </div>
            <ChevronDown />
          </summary>
          <dl className="pairs">
            {[
              ['First failure', i.startedAt],
              ['Confirmed', i.confirmedAt],
              ['Last failure', i.lastFailureAt],
              ['Resolved', i.resolvedAt],
            ].map(([key, date]) => (
              <div key={key}>
                <dt>{key}</dt>
                <dd>{stamp(date)}</dd>
              </div>
            ))}
          </dl>
        </details>
      ))}
    </div>
  )
}
export default function Incidents() {
  const [status, setStatus] = useState('all'),
    [page, setPage] = useState(1)
  const query = useRead('/incidents?page=' + page + (status === 'all' ? '' : '&status=' + status))
  const monitors = useRead('/monitors')
  return (
    <>
      <Head title="Incidents" sub="Follow confirmed failures from first observation to recovery.">
        <div className="tabs">
          {['all', 'open', 'resolved'].map((s) => (
            <button
              key={s}
              aria-pressed={s === status}
              onClick={() => {
                setStatus(s)
                setPage(1)
              }}
            >
              {s}
            </button>
          ))}
        </div>
      </Head>
      <div className="split">
        <section className="panel">
          <PanelTitle title={'Incident history' + (query.data ? ' (' + query.data.total + ')' : '')} />
          <Result query={monitors}>
            {(list) => (
              <Result query={query}>
                {(data) => (
                  <>
                    <IncidentList rows={data.items} monitors={list} />
                    <Pager data={data} onChange={setPage} />
                  </>
                )}
              </Result>
            )}
          </Result>
        </section>
        <section className="panel notes">
          <h2>How confirmation works</h2>
          <p>
            One or two failed checks mark a monitor unstable. A third opens an incident. Later failures
            update the same incident.
          </p>
          <p>
            One success starts recovery. A second consecutive success resolves the incident, even when
            that response was slow.
          </p>
          <p>
            Duration starts with the first observed failure. Expand an incident to see its timeline in
            local time.
          </p>
        </section>
      </div>
    </>
  )
}
