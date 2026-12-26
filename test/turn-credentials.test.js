import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import test from 'node:test'

import * as hub from '../server/room-hub.js'
import {
  issueTurnIceServers,
  readTurnConfig,
} from '../server/services/turn-credentials.js'

class RecordingWebSocket {
  constructor() {
    this.messages = []
  }

  send(serialized) {
    this.messages.push(JSON.parse(serialized))
  }

  close() {}
}

function welcomeMessage(ws) {
  return ws.messages.find((message) => message.type === 'welcome')
}

test('issues a deterministic coturn REST credential for the configured URLs', () => {
  const sharedSecret = 'server-only-shared-secret'
  const config = readTurnConfig({
    TURN_URLS: 'turn:arcade.example.com:3478?transport=udp, turns:arcade.example.com:5349?transport=tcp',
    TURN_SHARED_SECRET: sharedSecret,
  })
  const nowMs = 1_700_000_000_000
  const username = '1700003600:room-user'

  assert.deepEqual(config, {
    urls: [
      'turn:arcade.example.com:3478?transport=udp',
      'turns:arcade.example.com:5349?transport=tcp',
    ],
    sharedSecret,
    ttlSeconds: 3600,
  })
  assert.deepEqual(issueTurnIceServers(config, { subject: 'room user', nowMs }), [{
    urls: config.urls,
    username,
    credential: createHmac('sha1', sharedSecret).update(username).digest('base64'),
  }])
})

test('disables TURN when both environment variables are absent', () => {
  assert.equal(readTurnConfig({}), null)
  assert.equal(readTurnConfig({ TURN_URLS: ' ', TURN_SHARED_SECRET: '' }), null)
  assert.deepEqual(issueTurnIceServers(null, { subject: 'unused', nowMs: 0 }), [])
})

test('rejects partial configuration and non-TURN URLs', () => {
  assert.throws(
    () => readTurnConfig({ TURN_URLS: 'turn:arcade.example.com:3478' }),
    /TURN_URLS.*TURN_SHARED_SECRET|together/i,
  )
  assert.throws(
    () => readTurnConfig({ TURN_SHARED_SECRET: 'secret' }),
    /TURN_URLS.*TURN_SHARED_SECRET|together/i,
  )
  assert.throws(
    () => readTurnConfig({
      TURN_URLS: 'stun:arcade.example.com:3478',
      TURN_SHARED_SECRET: 'secret',
    }),
    /turn:|turns:/i,
  )
  assert.throws(
    () => readTurnConfig({
      TURN_URLS: 'turn:arcade.example.com:3478,https://arcade.example.com',
      TURN_SHARED_SECRET: 'secret',
    }),
    /turn:|turns:/i,
  )
})

test('rejects malformed TURN URLs instead of treating opaque URI paths as hosts', () => {
  const malformedUrls = [
    'turn:/',
    'turn:///foo',
    'turn:host/path',
    'turn:host:3478#fragment',
    'turn:user@host',
    'turn:host?foo=bar',
    'turn:host:3478?transport=sctp',
    'turn:host:3478?transport=udp&foo=bar',
    'turn::3478',
    'turn:host:not-a-port',
    'turn:host:0',
    'turn:host:65536',
  ]

  for (const url of malformedUrls) {
    assert.throws(
      () => readTurnConfig({ TURN_URLS: url, TURN_SHARED_SECRET: 'secret' }),
      /TURN_URLS|turn:|turns:/i,
      url,
    )
  }
})

test('defaults and bounds the credential TTL', () => {
  const base = {
    TURN_URLS: 'turn:arcade.example.com:3478',
    TURN_SHARED_SECRET: 'secret',
  }

  assert.equal(readTurnConfig(base).ttlSeconds, 3600)
  assert.equal(readTurnConfig({ ...base, TURN_CREDENTIAL_TTL_SECONDS: '1' }).ttlSeconds, 300)
  assert.equal(readTurnConfig({ ...base, TURN_CREDENTIAL_TTL_SECONDS: '999999' }).ttlSeconds, 86400)
  assert.throws(
    () => readTurnConfig({ ...base, TURN_CREDENTIAL_TTL_SECONDS: 'not-a-number' }),
    /TURN_CREDENTIAL_TTL_SECONDS|integer/i,
  )
})

test('adds only public TURN fields to the joining peer welcome', () => {
  const roomCode = 'TURNTEST'
  const sharedSecret = 'must-never-appear-in-a-websocket-message'
  const hostSocket = new RecordingWebSocket()
  const guestSocket = new RecordingWebSocket()
  const config = readTurnConfig({
    TURN_URLS: 'turn:arcade.example.com:3478?transport=udp',
    TURN_SHARED_SECRET: sharedSecret,
  })
  const hostIceServers = issueTurnIceServers(config, {
    subject: 'host',
    nowMs: 1_700_000_000_000,
  }).map((server) => ({ ...server, sharedSecret }))
  const guestIceServers = issueTurnIceServers(config, {
    subject: 'guest',
    nowMs: 1_700_000_001_000,
  })

  hub.ensureRoom(roomCode, { hostUserId: 10 })
  const host = hub.addPeer(roomCode, {
    user: { id: 10, username: 'host' },
    ws: hostSocket,
    iceServers: hostIceServers,
  })
  const guest = hub.addPeer(roomCode, {
    user: { id: 11, username: 'guest' },
    ws: guestSocket,
    iceServers: guestIceServers,
  })

  try {
    assert.deepEqual(welcomeMessage(hostSocket).iceServers, [{
      urls: hostIceServers[0].urls,
      username: hostIceServers[0].username,
      credential: hostIceServers[0].credential,
    }])
    assert.deepEqual(welcomeMessage(guestSocket).iceServers, guestIceServers)
    assert.equal(JSON.stringify(hostSocket.messages).includes(sharedSecret), false)
    assert.equal(JSON.stringify(guestSocket.messages).includes(sharedSecret), false)

    const hostArrivalNotice = hostSocket.messages.find((message) => message.type === 'peer-joined')
    assert.ok(hostArrivalNotice)
    assert.equal(Object.hasOwn(hostArrivalNotice, 'iceServers'), false)
    assert.equal(Object.hasOwn(hostArrivalNotice.peer, 'iceServers'), false)
  } finally {
    hub.removePeer(roomCode, guest.id)
    hub.removePeer(roomCode, host.id)
  }
})
