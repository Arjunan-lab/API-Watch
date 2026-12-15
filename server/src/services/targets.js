import { createHash } from 'node:crypto'
import { isIP } from 'node:net'
import dns from 'node:dns'
import ipaddr from 'ipaddr.js'
import { HttpError } from '../utils/errors.js'

const privateSuffix =
  /\.(localhost|internal|local|home|lan|localdomain|intranet|corp|arpa|onion|test|invalid|example)$/
const label = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/
const sensitive =
  /(?:token|password|passwd|secret|signature|credential|authorization|session|apikey|accesskey|privatekey|^key$|^auth$|^sig$|^code$)/i

// Only normalized DNS names reach the HTTPS connector. The lab is separate.
export function publicTarget(input) {
  const invalid = () =>
    new HttpError(400, 'Use a public HTTPS URL with a domain name and no custom port.')
  if (typeof input !== 'string') throw invalid()
  const value = input.trim()
  if (value.length > 2048 || !/^https:\/\/[^/?#]/i.test(value) || /[\s\x00-\x1f\x7f\\#]/.test(value))
    throw invalid()
  let url
  try {
    url = new URL(value)
  } catch {
    throw invalid()
  }
  const { hostname, href } = url
  if (
    url.protocol !== 'https:' ||
    url.port ||
    !hostname.includes('.') ||
    hostname.length > 253 ||
    !hostname.split('.').every((part) => label.test(part)) ||
    isIP(hostname) ||
    privateSuffix.test(hostname) ||
    href.length > 2048
  )
    throw invalid()
  if (
    url.username ||
    url.password ||
    value.slice(8).split(/[/?]/, 1)[0].includes('@') ||
    [...url.searchParams.keys()].some((key) => sensitive.test(key.replace(/[^a-z0-9]/gi, '')))
  ) {
    throw new HttpError(400, 'Remove credentials, keys and tokens. Only public URLs are supported.')
  }
  return { id: createHash('sha256').update(href).digest('hex').slice(0, 24), url: href }
}

export function publicAddress(address) {
  if (!ipaddr.IPv4.isValid(address)) return false
  const ip = ipaddr.parse(address)
  return ip.range() === 'unicast' && !ip.match(ipaddr.parse('168.63.129.16'), 32)
}

// Return a vetted IP directly to the socket, avoiding a second, unchecked lookup.
export function safeLookup(hostname, options, callback) {
  dns.lookup(hostname, { all: true, family: 4 }, (err, records) => {
    if (err) return callback(err)
    if (!records.length || records.some((r) => r.family !== 4 || !publicAddress(r.address))) {
      return callback(Object.assign(new Error('Destination blocked'), { code: 'BLOCKED_ADDRESS' }))
    }
    if (options.all) return callback(null, records)
    callback(null, records[0].address, 4)
  })
}

export const blockedDestination = () =>
  new HttpError(400, 'This destination is restricted. Choose a public HTTPS endpoint.')

// Refuse to persist a private or unresolvable URL. Check again at every connection.
export async function verifyDestination(endpoint) {
  const { hostname } = new URL(endpoint)
  await new Promise((resolve, reject) => {
    const timeout = setTimeout(
      () => reject(new HttpError(400, 'DNS lookup timed out. Try saving again.')),
      5000,
    )
    safeLookup(hostname, {}, (err) => {
      clearTimeout(timeout)
      if (!err) return resolve()
      reject(
        err.code === 'BLOCKED_ADDRESS'
          ? blockedDestination()
          : new HttpError(400, 'Cannot resolve this public hostname. Check the URL.'),
      )
    })
  })
}

export function pastedTarget(input, config) {
  const target = publicTarget(input)
  const preset = config.targets.get(target.id)
  if (preset?.url === target.url) return { ...target, custom: false }
  if (!config.allowPublicUrls)
    throw new HttpError(400, 'This server accepts only the HTTPS endpoints listed in Settings.')
  return { ...target, custom: true }
}

export function checkTarget(m, config) {
  const target =
    m.custom && config.allowPublicUrls ? publicTarget(m.endpoint) : config.targets.get(m.targetId)
  if (!target || target.id !== m.targetId || target.url !== m.endpoint)
    throw new HttpError(409, 'This target is no longer approved.')
  return target
}
