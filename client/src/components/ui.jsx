import { useEffect, useRef } from 'react'
import { X, RefreshCw, ChevronLeft, ChevronRight, Plus, ArrowRight } from 'lucide-react'
import { Link } from 'react-router-dom'
import { capital, clock, count } from '../display.js'

export function Brand() {
  return (
    <span className="brand">
      <img src="/mark.svg" width="34" height="31" alt="" />
      APIWatch
    </span>
  )
}
export { capital, count, ms, percent, stamp, clock, duration, elapsed } from '../display.js'
export function Status({ value }) {
  return (
    <span className={'status ' + value}>
      <i />
      {capital(value)}
    </span>
  )
}
export function Head({ title, sub, children }) {
  return (
    <header className="head">
      <div>
        <h1>{title}</h1>
        {sub && <p>{sub}</p>}
      </div>
      {children && <div className="actions">{children}</div>}
    </header>
  )
}
const periods = [
  [1, '1h'],
  [24, '24h'],
  [168, '7d'],
  [720, '30d'],
]
export function Range({ value, onChange }) {
  return (
    <div className="tabs" role="group" aria-label="Reporting period">
      {periods.map(([time, label]) => (
        <button key={time} aria-pressed={value === time} onClick={() => onChange(time)}>
          {label}
        </button>
      ))}
    </div>
  )
}
export function ErrorText({ error }) {
  return error ? (
    <p role="alert" className="error">
      {error.message}
    </p>
  ) : null
}
export function Result({ query, children }) {
  if (query.isPending)
    return (
      <div className="panel skeleton" role="status" aria-label="Loading">
        <i />
        <i />
        <i />
        <i />
      </div>
    )
  return (
    <>
      {query.isError && (
        <div className="notice" role="alert">
          {query.error.message}{' '}
          {query.dataUpdatedAt ? 'Showing data from ' + clock(query.dataUpdatedAt) + '.' : ''}
          <button className="bare" onClick={() => query.refetch()}>
            <RefreshCw />
            Retry
          </button>
        </div>
      )}
      {query.data != null && children(query.data)}
    </>
  )
}
export function Modal({ title, onClose, children }) {
  const ref = useRef()
  useEffect(() => {
    const dialog = ref.current
    dialog.showModal()
    return () => dialog.close()
  }, [])
  return (
    <dialog aria-labelledby="modal-title" ref={ref} onCancel={onClose}>
      <div className="between">
        <h2 id="modal-title">{title}</h2>
        <button className="icon bare" onClick={onClose} aria-label="Close">
          <X />
        </button>
      </div>
      {children}
    </dialog>
  )
}
export function Pager({ data, onChange }) {
  const { total, page, limit } = data
  if (total <= limit && page === 1) return null
  return (
    <div className="pager">
      <span>
        {count((page - 1) * limit + 1)}–{count(Math.min(page * limit, total))} of {count(total)}
      </span>
      <button disabled={page === 1} onClick={() => onChange(page - 1)} aria-label="Previous page">
        <ChevronLeft />
      </button>
      <button disabled={page * limit >= total} onClick={() => onChange(page + 1)} aria-label="Next page">
        <ChevronRight />
      </button>
    </div>
  )
}
export function Add({ onClick }) {
  return (
    <button className="primary" onClick={onClick}>
      <Plus />
      Add monitor
    </button>
  )
}
export function PanelTitle({ title, link, children }) {
  return (
    <div className="between">
      <h2>{title}</h2>
      {link ? (
        <Link className="subtle" to={link}>
          View all
          <ArrowRight />
        </Link>
      ) : (
        children
      )}
    </div>
  )
}
