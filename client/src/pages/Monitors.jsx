import { useState } from 'react'
import { Search } from 'lucide-react'
import { useRead } from '../api'
import { Head, Add, capital, Result } from '../components/ui'
import { MonitorList, QuickLink } from '../components/Monitors'
export default function Monitors({ create }) {
  const [search, setSearch] = useState(''),
    [filter, setFilter] = useState('')
  const q = useRead('/dashboard?hours=24')
  const list = q.data?.monitors || []
  const rows = list.filter(
    (m) =>
      (!filter || m.status === filter) &&
      (m.name + ' ' + m.endpoint).toLowerCase().includes(search.toLowerCase().trim()),
  )
  return (
    <>
      <Head title="Monitors" sub={list.length + ' of 10 monitors configured'}>
        <QuickLink />
        <Add onClick={create} />
      </Head>
      <section className="panel">
        <div className="tools">
          <label className="field">
            <Search />
            <input
              aria-label="Search monitors"
              placeholder="Search monitors"
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </label>
          <select
            aria-label="Filter by status"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          >
            <option value="">All states</option>
            {['unknown', 'operational', 'unstable', 'down', 'recovering', 'degraded', 'paused'].map(
              (s) => (
                <option value={s} key={s}>
                  {capital(s)}
                </option>
              ),
            )}
          </select>
        </div>
        <Result query={q}>
          {() =>
            rows.length ? (
              <MonitorList monitors={rows} deletable />
            ) : (
              <p className="empty">
                {list.length
                  ? 'No monitors match your filters.'
                  : 'Add a monitor to start checking an endpoint.'}
              </p>
            )
          }
        </Result>
      </section>
    </>
  )
}
