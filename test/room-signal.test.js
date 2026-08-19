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
  globalThis.location = { protocol: 'https:', host: 'arcade.abcds.de' }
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
