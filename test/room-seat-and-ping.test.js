import assert from 'node:assert/strict'
import test from 'node:test'

import {
  addPeer,
  ensureRoom,
  getOnlinePeerCount,
  relay,
  removePeer,
  setRoomAllowPlay,
} from '../server/room-hub.js'
import { useRoomSignal } from '../src/composables/useRoomSignal.js'
import { useWebRTC } from '../src/composables/useWebRTC.js'

function fakeWs() {
  const messages = []
  return {
    messages,
    send(raw) {
      messages.push(JSON.parse(raw))
    },
    close() {},
  }
}

test('room-hub enforces single-guest 2P seat exclusivity, host handoff, guest claim/release, and online counts', () => {
  const code = 'SEAT99'
  ensureRoom(code, { hostUserId: 101, allowPlay: true })
  assert.equal(getOnlinePeerCount(code), 0)

  const hostWs = fakeWs()
  const aliceWs = fakeWs()
  const bobWs = fakeWs()

  try {
    const host = addPeer(code, { user: { id: 101, username: 'host' }, ws: hostWs })
    assert.equal(getOnlinePeerCount(code), 1)
    assert.equal(hostWs.messages[0].p2PeerId, null)

    // First joining guest (Alice) automatically takes 2P seat
    const alice = addPeer(code, { user: { id: 202, username: 'alice' }, ws: aliceWs })
    assert.equal(getOnlinePeerCount(code), 2)
    assert.equal(aliceWs.messages[0].p2PeerId, alice.id)
    assert.equal(hostWs.messages.at(-1).p2PeerId, alice.id)

    // Second joining guest (Bob) enters as spectator — Alice keeps 2P!
    const bob = addPeer(code, { user: { id: 303, username: 'bob' }, ws: bobWs })
    assert.equal(getOnlinePeerCount(code), 3)
    assert.equal(bobWs.messages[0].p2PeerId, alice.id)

    // Non-host Bob cannot force-assign 2P to himself
    relay(code, bob.id, { type: 'assign-p2', peerId: bob.id })
    assert.notEqual(bobWs.messages.at(-1).type, 'seat-updated')

    // Host hands 2P controller over to Bob
    relay(code, host.id, { type: 'assign-p2', peerId: bob.id })
    assert.deepEqual(hostWs.messages.at(-1), {
      type: 'seat-updated',
      p2PeerId: bob.id,
      allowPlay: true,
    })
    assert.equal(aliceWs.messages.at(-1).p2PeerId, bob.id)
    assert.equal(bobWs.messages.at(-1).p2PeerId, bob.id)

    // Bob voluntarily releases 2P seat -> vacant (null)
    relay(code, bob.id, { type: 'release-p2' })
    assert.equal(hostWs.messages.at(-1).p2PeerId, null)

    // Alice claims the vacant 2P seat
    relay(code, alice.id, { type: 'claim-p2' })
    assert.equal(hostWs.messages.at(-1).p2PeerId, alice.id)

    // Turning off allowPlay revokes 2P seat immediately
    setRoomAllowPlay(code, false)
    assert.deepEqual(hostWs.messages.at(-1), {
      type: 'seat-updated',
      p2PeerId: null,
      allowPlay: false,
    })

    // Guest cannot claim while allowPlay is false
    relay(code, alice.id, { type: 'claim-p2' })
    assert.equal(hostWs.messages.at(-1).p2PeerId, null)
  } finally {
    for (const ws of [hostWs, aliceWs, bobWs]) {
      const welcome = ws.messages.find((m) => m.type === 'welcome')
      if (welcome?.peerId) removePeer(code, welcome.peerId)
    }
  }
  assert.equal(getOnlinePeerCount(code), 0)
})

test('useRoomSignal sends assign-p2, claim-p2, and release-p2 messages', () => {
  const origWs = globalThis.WebSocket
  const origLoc = globalThis.location
  const sent = []
  class MockWs {
    static OPEN = 1
    constructor() {
      this.readyState = 1
    }
    send(payload) {
      sent.push(JSON.parse(payload))
    }
    close() {}
  }
  globalThis.WebSocket = MockWs
  globalThis.location = { protocol: 'http:', host: '127.0.0.1:3000' }

  try {
    const sig = useRoomSignal({ code: 'SEAT99' })
    sig.connect()
    sig.assignP2('peer-bob')
    sig.assignP2(null)
    sig.claimP2()
    sig.releaseP2()
    assert.deepEqual(sent, [
      { type: 'assign-p2', peerId: 'peer-bob' },
      { type: 'assign-p2', peerId: null },
      { type: 'claim-p2' },
      { type: 'release-p2' },
    ])
    sig.close()
  } finally {
    globalThis.WebSocket = origWs
    globalThis.location = origLoc
  }
})

test('useWebRTC forwards sender peerId on input DataChannel and measures ping/pong RTT via controls channel', async () => {
  const origPc = globalThis.RTCPeerConnection
  const origSdp = globalThis.RTCSessionDescription

  class MockDc {
    constructor(label) {
      this.label = label
      this.readyState = 'connecting'
      this.sent = []
    }
    open() {
      this.readyState = 'open'
      this.onopen?.()
    }
    receive(obj) {
      this.onmessage?.({ data: JSON.stringify(obj) })
    }
    send(raw) {
      this.sent.push(JSON.parse(raw))
    }
    close() {
      this.readyState = 'closed'
      this.onclose?.()
    }
  }

  const pcs = []
  class MockPc {
    constructor() {
      this.channels = []
      pcs.push(this)
    }
    createDataChannel(label) {
      const dc = new MockDc(label)
      this.channels.push(dc)
      return dc
    }
    addTrack() {}
    async createOffer() { return { type: 'offer', sdp: 'o' } }
    async setLocalDescription() {}
    close() {}
  }

  globalThis.RTCPeerConnection = MockPc
  globalThis.RTCSessionDescription = class {
    constructor(d) { Object.assign(this, d) }
  }

  const dataMessages = []
  const latencySamples = []
  const stateEvents = []

  try {
    const rtc = useWebRTC({
      signal: { sendIce() {}, sendOffer() { return true }, sendAnswer() {} },
      onDataMessage: (msg, peerId) => dataMessages.push({ msg, peerId }),
      onLatency: (rttMs, peerId) => latencySamples.push({ rttMs, peerId }),
      onStateChange: (state, peerId) => stateEvents.push({ state, peerId }),
      pingIntervalMs: 25,
    })

    await rtc.startCall('guest-bob', { getTracks: () => [] })
    const [inputDc, controlsDc] = pcs[0].channels
    inputDc.open()
    controlsDc.open()

    // DataChannel state transitions include peerId (I1)
    assert.deepEqual(stateEvents, [
      { state: 'dc:open', peerId: 'guest-bob' },
      { state: 'controls:open', peerId: 'guest-bob' },
    ])

    // Sender peerId forwarded on input DataChannel!
    inputDc.receive({ type: 'input', action: 'down', button: 'a' })
    assert.deepEqual(dataMessages, [
      { msg: { type: 'input', action: 'down', button: 'a' }, peerId: 'guest-bob' },
    ])

    // Future-timestamp pong (negative elapsed) is discarded rather than clamped to 1ms (M4)
    controlsDc.receive({ type: 'pong', ts: performance.now() + 5000 })
    assert.equal(latencySamples.length, 0)

    // Inbound ping gets immediate pong response
    controlsDc.receive({ type: 'ping', ts: 4321 })
    assert.deepEqual(controlsDc.sent.at(-1), { type: 'pong', ts: 4321 })

    // Echo back pong for outbound ping, verify RTT callback
    await new Promise((r) => setTimeout(r, 35))
    const outboundPing = controlsDc.sent.find((m) => m.type === 'ping')
    assert.ok(outboundPing, 'expected outbound ping on controls channel')
    controlsDc.receive({ type: 'pong', ts: outboundPing.ts - 18 })
    assert.equal(latencySamples.length, 1)
    assert.equal(latencySamples[0].peerId, 'guest-bob')
    assert.ok(latencySamples[0].rttMs >= 18)

    rtc.close()
  } finally {
    globalThis.RTCPeerConnection = origPc
    globalThis.RTCSessionDescription = origSdp
  }
})
