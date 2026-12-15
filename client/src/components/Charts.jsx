import { useState } from 'react'
import { chartTicks } from '../display.js'
import {
  ResponsiveContainer,
  ComposedChart,
  Area,
  Bar,
  CartesianGrid,
  XAxis,
  YAxis,
  Tooltip,
} from 'recharts'
import { count, percent, ms, duration, PanelTitle } from './ui'

export function Metrics({ items }) {
  return (
    <dl className="metrics">
      {items.map(([label, value, hint]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd className={value === '—' ? 'missing' : ''}>{value}</dd>
          {hint && <dd className="hint">{hint}</dd>}
        </div>
      ))}
    </dl>
  )
}
export function Summary({ data }) {
  return (
    <Metrics
      items={[
        [
          'Observed uptime',
          percent(data.uptime),
          count(data.successes) + ' of ' + count(data.total) + ' successful',
        ],
        ['Mean latency', ms(data.meanMs), 'Successful checks'],
        ['P95 latency', ms(data.p95Ms), 'Nearest rank'],
        ['Mean recovery', duration(data.mttrMs), data.resolved + ' resolved incidents'],
      ]}
    />
  )
}
export function Trend({ data }) {
  const [metric, setKey] = useState('')
  const key = metric || (data.buckets.filter((b) => b.successes).length < 4 ? 'latencyMs' : 'meanMs')
  const single = key === 'latencyMs',
    isTime = key !== 'total'
  const rows = single ? data.samples : data.buckets
  const unit = data.step === 86400000 ? 'day' : data.step === 3600000 ? 'hour' : 'minute'
  const format = (t) =>
    new Date(t).toLocaleString(
      'en-GB',
      single
        ? { hour: '2-digit', minute: '2-digit', second: '2-digit', timeZone: 'UTC' }
        : unit === 'day'
          ? { day: 'numeric', month: 'short', timeZone: 'UTC' }
          : { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' },
    )
  const used = rows.filter((b) => b[key] != null && (isTime || b.total)).length
  const max = Math.max(...rows.map((b) => b[key] || 0))
  const ticks = chartTicks(max)
  return (
    <section className="panel trend">
      <PanelTitle title={isTime ? 'Response time' : 'Check volume'}>
        <select
          aria-label="Chart metric"
          className="mini"
          value={key}
          onChange={(e) => setKey(e.target.value)}
        >
          <option value="latencyMs">Per check</option>
          <option value="meanMs">Mean latency</option>
          <option value="total">All checks</option>
        </select>
      </PanelTitle>
      <div className="chart">
        {used ? (
          <ResponsiveContainer width="100%" height="100%" minWidth={1}>
            <ComposedChart data={rows} margin={{ left: 0, right: 12, top: 12, bottom: 0 }}>
              <CartesianGrid vertical={false} stroke="var(--line)" strokeDasharray="3 4" />
              <XAxis
                tick={{ fill: '#aabbd0', fontSize: 11 }}
                dataKey="time"
                axisLine={false}
                tickLine={false}
                tickFormatter={format}
                tickMargin={10}
                minTickGap={18}
                height={32}
              />
              <YAxis
                tick={{ fill: '#aabbd0', fontSize: 11 }}
                width={isTime ? 67 : 40}
                axisLine={false}
                tickLine={false}
                ticks={ticks}
                domain={[0, ticks.at(-1)]}
                tickFormatter={(v) => v + (isTime ? ' ms' : '')}
              />
              <Tooltip
                cursor={{ stroke: '#879bb4', fill: '#293443' }}
                labelFormatter={(t) => new Date(t).toISOString().slice(0, 19).replace('T', ' ') + ' UTC'}
                formatter={(v) => [
                  isTime ? ms(v) : count(v),
                  single ? 'Response' : isTime ? 'Mean' : 'Checks',
                ]}
                contentStyle={{
                  background: 'var(--ground)',
                  border: '1px solid var(--control)',
                  borderRadius: 6,
                }}
                itemStyle={{ color: 'var(--accent)' }}
              />
              {isTime && used > 1 ? (
                <Area
                  type="linear"
                  dataKey={key}
                  stroke="#34d399"
                  strokeWidth={2}
                  fill="#34d399"
                  fillOpacity={0.09}
                  dot={(p) => {
                    const row = rows[p.index]
                    if (
                      row?.[key] == null ||
                      (!single && (rows[p.index - 1]?.[key] != null || rows[p.index + 1]?.[key] != null))
                    )
                      return null
                    return <circle key={p.index} cx={p.cx} cy={p.cy} r={3} fill="#34d399" />
                  }}
                  connectNulls={false}
                  isAnimationActive={false}
                />
              ) : (
                <Bar dataKey={key} fill="#34d399" maxBarSize={20} isAnimationActive={false} />
              )}
            </ComposedChart>
          </ResponsiveContainer>
        ) : (
          <div className="no-chart">
            {isTime ? 'Waiting for a successful check.' : 'No checks in this period.'}
          </div>
        )}
      </div>
      <small>
        {single
          ? 'Last ' +
            rows.length +
            ' successful ' +
            (rows.length === 1 ? 'check' : 'checks') +
            ' · In order, UTC'
          : 'Per ' + unit + ' in UTC · ' + count(data.total) + ' checks'}
      </small>
    </section>
  )
}
