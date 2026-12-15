import { z } from 'zod'
import { HttpError } from '../utils/errors.js'
export const login = z.strictObject({
  email: z.string().trim().toLowerCase().max(254).email('Use a valid email address.'),
  password: z
    .string()
    .refine((s) => Array.from(s).length >= 8, 'Use at least 8 characters.')
    .refine((s) => Buffer.byteLength(s) <= 72, 'Password must fit in 72 UTF-8 bytes.'),
})
export const register = login.extend({ name: z.string().trim().min(1).max(64) })
const settings = z.strictObject({
  name: z.string().trim().min(1).max(80),
  interval: z.int().min(60, 'Interval must be at least 60 seconds.').max(3600),
  timeoutMs: z.int().min(1000).max(10000),
  slowThresholdMs: z.int().min(1).max(10000),
  expectedStatus: z
    .int()
    .min(100)
    .max(599)
    .refine((n) => n < 300 || n >= 400, 'Redirects cannot be monitored as successes.'),
})
export const create = settings.extend({ targetId: z.string().min(1).max(24) }),
  edit = settings.partial().refine((s) => Object.keys(s).length > 0, 'Choose a setting to change.')
export const defaults = { interval: 60, timeoutMs: 5000, slowThresholdMs: 1000, expectedStatus: 200 }
const url = z.string().trim().min(1, 'Enter an API URL.').max(2048)
export const createFromUrl = settings.extend({ url })
export const quickCheck = z.strictObject({
  url,
  timeoutMs: settings.shape.timeoutMs.default(defaults.timeoutMs),
  slowThresholdMs: settings.shape.slowThresholdMs.default(defaults.slowThresholdMs),
  expectedStatus: settings.shape.expectedStatus.default(defaults.expectedStatus),
})
export function validateThreshold(input) {
  if (input.slowThresholdMs >= input.timeoutMs)
    throw new HttpError(400, 'The slow threshold must be shorter than the timeout.')
}
export const mode = z.strictObject({
  mode: z.enum(['healthy', 'slow', 'error', 'timeout', 'unavailable']),
})
export function validateId(id) {
  if (!/^[0-9a-f]{24}$/i.test(id)) throw new HttpError(400, 'Invalid ID.')
  return id
}
export const paging = z.object({
  page: z.coerce.number().int().min(1).max(100000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(50),
})
export const incidentFilter = z.object({ status: z.enum(['open', 'resolved']).optional() })
export function range(query) {
  const { from, to, hours } = z
    .object({
      from: z.iso.datetime().optional(),
      to: z.iso.datetime().optional(),
      hours: z.coerce.number().int().min(1).max(720).default(24),
    })
    .parse(query)
  const end = to ? new Date(to) : new Date()
  const start = from ? new Date(from) : new Date(+end - hours * 3600000)
  if (start >= end || +end - +start > 30 * 86400000 || +end > Date.now() + 1000)
    throw new HttpError(400, 'Select a past range of up to 30 days.')
  return { $gte: start, $lte: end }
}
