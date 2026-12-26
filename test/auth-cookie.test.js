import assert from 'node:assert/strict'
import test from 'node:test'
import { shouldUseSecureCookie } from '../server/middleware/auth.js'

function mockContext(url, headers = {}) {
  const normalized = Object.fromEntries(
    Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]),
  )
  return {
    req: {
      url,
      header: (name) => normalized[name.toLowerCase()],
    },
  }
}

test('auto mode omits Secure on plain LAN HTTP even when NODE_ENV=production', () => {
  const c = mockContext('http://192.168.1.50:3000/api/auth/login')
  assert.equal(shouldUseSecureCookie(c, { NODE_ENV: 'production' }), false)
})

test('auto mode enables Secure on direct HTTPS or X-Forwarded-Proto: https', () => {
  const directHttps = mockContext('https://arcade.example.com/api/auth/login')
  assert.equal(shouldUseSecureCookie(directHttps, { NODE_ENV: 'production' }), true)

  const proxiedHttps = mockContext('http://127.0.0.1:3000/api/auth/login', {
    'X-Forwarded-Proto': 'https, http',
  })
  assert.equal(shouldUseSecureCookie(proxiedHttps, { NODE_ENV: 'production' }), true)

  const proxiedHttp = mockContext('http://127.0.0.1:3000/api/auth/login', {
    'X-Forwarded-Proto': 'http',
  })
  assert.equal(shouldUseSecureCookie(proxiedHttp, { NODE_ENV: 'production' }), false)
})

test('explicit COOKIE_SECURE=true or false overrides auto detection', () => {
  const httpCtx = mockContext('http://192.168.1.50:3000/api/auth/login')
  const httpsCtx = mockContext('https://arcade.example.com/api/auth/login')

  assert.equal(shouldUseSecureCookie(httpCtx, { COOKIE_SECURE: 'true' }), true)
  assert.equal(shouldUseSecureCookie(httpCtx, { COOKIE_SECURE: '1' }), true)
  assert.equal(shouldUseSecureCookie(httpsCtx, { COOKIE_SECURE: 'false' }), false)
  assert.equal(shouldUseSecureCookie(httpsCtx, { COOKIE_SECURE: '0' }), false)
})
