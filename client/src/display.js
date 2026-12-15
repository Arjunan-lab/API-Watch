export const capital = (s) => s.charAt(0).toUpperCase() + s.slice(1)
export const count = (n) => Number(n).toLocaleString('en-US')
export const ms = (n) => (n == null ? '—' : count(Math.round(n)) + ' ms')
export const percent = (n) => (n == null ? '—' : n.toFixed(2) + '%')
export const stamp = (d) =>
  d
    ? new Date(d).toLocaleString('en-GB', {
        day: '2-digit',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      })
    : '—'
export const clock = (d) => new Date(d).toLocaleTimeString('en-GB')
export function duration(n) {
  if (n == null) return '—'
  const s = Math.max(0, Math.floor(n / 1000))
  if (!s && n > 0) return '<1s'
  if (s < 60) return s + 's'
  if (s < 3600) return Math.floor(s / 60) + 'm ' + (s % 60) + 's'
  return Math.floor(s / 3600) + 'h ' + (Math.floor(s / 60) % 60) + 'm'
}
export const elapsed = (i) => duration(+new Date(i.resolvedAt || Date.now()) - new Date(i.startedAt))

export function chartTicks(max) {
  const power = 10 ** Math.max(0, Math.floor(Math.log10(Math.max(1, max / 4))))
  const step =
    power *
    ([1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find(
      (x) => x * power > max / 4 && Number.isInteger(x * power),
    ) || 10)
  return [0, step, step * 2, step * 3, step * 4]
}
