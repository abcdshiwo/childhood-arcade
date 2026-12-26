import assert from 'node:assert/strict'
import { afterEach, beforeEach, test } from 'node:test'

import { useRoomSignal } from '../src/composables/useRoomSignal.js'

class FakeWebSocket {
  static OPEN = 1
  static instances = []

  constructor(url) {
    this.url = url
    this.readyState = 0
    this.sent = []
    FakeWebSocket.instances.push(this)
  }

  send(payload) {
    this.sent.push(JSON.parse(payload))
  }

  close() {
    this.readyState = 3
    this.onclose?.()
  }
}

let originalWebSocket
let originalLocation

beforeEach(() => {
  FakeWebSocket.instances.length = 0
  originalWebSocket = globalThis.WebSocket
  originalLocation = globalThis.location
  globalThis.WebSocket = FakeWebSocket
  globalThis.location = { protocol: 'https:', host: 'arcade.example.com' }
})

afterEach(() => {
  globalThis.WebSocket = originalWebSocket
  globalThis.location = originalLocation
})

test('returns offer delivery status to the WebRTC caller', () => {
  const signal = useRoomSignal({ code: 'ROOM1' })
  assert.equal(signal.sendOffer('peer-1', { type: 'offer' }), false)

  signal.connect()
  const socket = FakeWebSocket.instances[0]
  socket.readyState = FakeWebSocket.OPEN

  assert.equal(signal.sendOffer('peer-1', { type: 'offer' }), true)
  assert.deepEqual(socket.sent, [{ type: 'offer', to: 'peer-1', sdp: { type: 'offer' } }])
  signal.close()
})

test('carries the negotiation token through offer answer and ICE frames', () => {
  const signal = useRoomSignal({ code: 'ROOM1' })
  signal.connect()
  const socket = FakeWebSocket.instances[0]
  socket.readyState = FakeWebSocket.OPEN

  signal.sendOffer('peer-1', { type: 'offer' }, '1710000000000-1')
  signal.sendAnswer('peer-1', { type: 'answer' }, '1710000000000-1')
  signal.sendIce('peer-1', { candidate: 'candidate:1' }, '1710000000000-1')

  assert.deepEqual(socket.sent, [
    { type: 'offer', to: 'peer-1', sdp: { type: 'offer' }, negotiationId: '1710000000000-1' },
    { type: 'answer', to: 'peer-1', sdp: { type: 'answer' }, negotiationId: '1710000000000-1' },
    {
      type: 'ice',
      to: 'peer-1',
      candidate: { candidate: 'candidate:1' },
      negotiationId: '1710000000000-1',
    },
  ])
  signal.close()
})
