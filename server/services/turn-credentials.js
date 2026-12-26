import { createHmac } from 'node:crypto'
import { isIP } from 'node:net'

const DEFAULT_TTL_SECONDS = 3600
const MIN_TTL_SECONDS = 300
const MAX_TTL_SECONDS = 86400
const TURN_URL_PATTERN = /^(turn|turns):(\[[0-9A-Fa-f:.]+\]|[A-Za-z0-9._~-]+)(?::([0-9]{1,5}))?(?:\?transport=(udp|tcp))?$/

export function readTurnConfig(env = process.env) {
  const rawUrls = String(env.TURN_URLS ?? '').trim()
  const sharedSecret = String(env.TURN_SHARED_SECRET ?? '').trim()

  if (!rawUrls && !sharedSecret) return null
  if (!rawUrls || !sharedSecret) {
    throw new Error('TURN_URLS and TURN_SHARED_SECRET must be configured together')
  }

  const urls = rawUrls
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean)
    .map(parseTurnUrl)
  if (urls.length === 0) throw new Error('TURN_URLS must contain at least one turn: or turns: URL')

  const rawTtl = String(env.TURN_CREDENTIAL_TTL_SECONDS ?? '').trim()
  const requestedTtl = rawTtl ? Number(rawTtl) : DEFAULT_TTL_SECONDS
  if (!Number.isInteger(requestedTtl)) {
    throw new Error('TURN_CREDENTIAL_TTL_SECONDS must be an integer')
  }

  return {
    urls,
    sharedSecret,
    ttlSeconds: Math.min(MAX_TTL_SECONDS, Math.max(MIN_TTL_SECONDS, requestedTtl)),
  }
}

export function issueTurnIceServers(config, { subject, nowMs = Date.now() } = {}) {
  if (!config) return []
  const expiresAt = Math.floor(nowMs / 1000) + config.ttlSeconds
  const username = `${expiresAt}:${sanitizeSubject(subject)}`
  const credential = createHmac('sha1', config.sharedSecret)
    .update(username)
    .digest('base64')

  return [{
    urls: [...config.urls],
    username,
    credential,
  }]
}

function parseTurnUrl(value) {
  const match = TURN_URL_PATTERN.exec(value)
  if (!match) {
    throw new Error('TURN_URLS entries must be valid turn: or turns: URLs')
  }

  const host = match[2]
  if (host.startsWith('[') && isIP(host.slice(1, -1)) !== 6) {
    throw new Error('TURN_URLS entries must contain a valid host')
  }

  if (match[3]) {
    const port = Number(match[3])
    if (port < 1 || port > 65535) {
      throw new Error('TURN_URLS entries must contain a valid port')
    }
  }

  return value
}

function sanitizeSubject(subject) {
  const sanitized = String(subject ?? '')
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64)
  return sanitized || 'anonymous'
}
