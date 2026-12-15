export class HttpError extends Error {
  constructor(status, message, code) {
    super(message)
    this.status = status
    this.code =
      code ||
      {
        400: 'VALIDATION_ERROR',
        401: 'UNAUTHORIZED',
        404: 'NOT_FOUND',
        409: 'CONFLICT',
        429: 'RATE_LIMIT',
        503: 'UNAVAILABLE',
      }[status]
  }
}
export function requireItem(value, name = 'Monitor') {
  if (!value) throw new HttpError(404, name + ' not found.')
  return value
}
export function handleError(error, req, res, next) {
  if (res.headersSent) return next(error)
  if (error instanceof HttpError)
    return res.status(error.status).json({ error: { code: error.code, message: error.message } })
  if (error.name === 'ZodError')
    return res
      .status(400)
      .json({ error: { code: 'VALIDATION_ERROR', message: error.issues[0].message } })
  if (error.status >= 400 && error.status < 500)
    return res
      .status(error.status)
      .json({ error: { code: 'INVALID_REQUEST', message: 'Check the JSON format and request size.' } })
  console.error('Request failed', error.name)
  res
    .status(500)
    .json({ error: { code: 'INTERNAL_ERROR', message: 'Request failed. Please try again.' } })
}
