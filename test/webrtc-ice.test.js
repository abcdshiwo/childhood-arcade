import assert from 'node:assert/strict'
import { afterEach, beforeEach, test } from 'node:test'

import { useWebRTC } from '../src/composables/useWebRTC.js'

class FakeDataChannel {
  constructor(label) {
    this.label = label
    this.readyState = 'connecting'
  }

  close() {
    this.readyState = 'closed'
  }
}

class FakePeerConnection {
  static instances = []
  static nextRemoteDescriptionGate = null
  static nextRemoteDescriptionError = null
  static nextOfferGate = null

  constructor(configuration) {
    this.configuration = configuration
    this.connectionState = 'new'
    this.iceConnectionState = 'new'
    this.remoteDescription = null
    this.addedCandidates = []
    this.channels = []
    this.closed = false
    this.remoteDescriptionGate = FakePeerConnection.nextRemoteDescriptionGate
    this.remoteDescriptionError = FakePeerConnection.nextRemoteDescriptionError
    this.offerGate = FakePeerConnection.nextOfferGate
    FakePeerConnection.nextRemoteDescriptionGate = null
    FakePeerConnection.nextRemoteDescriptionError = null
    FakePeerConnection.nextOfferGate = null
    FakePeerConnection.instances.push(this)
  }

  addTrack() {}

  createDataChannel(label) {
    const channel = new FakeDataChannel(label)
    this.channels.push(channel)
    return channel
  }

  async createOffer() {
    if (this.offerGate) await this.offerGate
    return { type: 'offer', sdp: 'offer' }
  }

  async createAnswer() {
    return { type: 'answer', sdp: 'answer' }
  }

  async setLocalDescription() {}

  async setRemoteDescription(description) {
    if (this.remoteDescriptionGate) await this.remoteDescriptionGate
    if (this.remoteDescriptionError) throw this.remoteDescriptionError
    this.remoteDescription = description
  }

  async addIceCandidate(candidate) {
    if (!this.remoteDescription) throw new Error('remote description is not ready')
    this.addedCandidates.push(candidate)
  }

  close() {
    this.closed = true
  }
}

const stream = { getTracks: () => [] }

function signalStub() {
  return {
    sendIce() {},
    sendOffer() {},
    sendAnswer() {},
  }
}

function deferred() {
  let resolve
  const promise = new Promise((done) => { resolve = done })
  return { promise, resolve }
}

function delay(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds))
}

beforeEach(() => {
  FakePeerConnection.instances.length = 0
  FakePeerConnection.nextRemoteDescriptionGate = null
  FakePeerConnection.nextRemoteDescriptionError = null
  FakePeerConnection.nextOfferGate = null
  globalThis.RTCPeerConnection = FakePeerConnection
  globalThis.RTCSessionDescription = class {
    constructor(description) { Object.assign(this, description) }
  }
})

afterEach(() => {
  delete globalThis.RTCPeerConnection
  delete globalThis.RTCSessionDescription
})

test('retains ICE before the peer exists and while remote SDP is pending', async () => {
  const rtc = useWebRTC({ signal: signalStub() })
  const firstCandidate = { candidate: 'candidate:first' }
  const secondCandidate = { candidate: 'candidate:second' }

  await rtc.handleIce('peer-1', firstCandidate)
  const remoteDescription = deferred()
  FakePeerConnection.nextRemoteDescriptionGate = remoteDescription.promise
  const offerPromise = rtc.handleOffer('peer-1', { type: 'offer', sdp: 'offer' })
  const peer = FakePeerConnection.instances[0]
  await Promise.resolve()
  await rtc.handleIce('peer-1', secondCandidate)

  assert.deepEqual(peer.addedCandidates, [])
  remoteDescription.resolve()
  await offerPromise
  assert.deepEqual(peer.addedCandidates, [firstCandidate, secondCandidate])
  rtc.close()
})

test('caps pending ICE across stale negotiation tokens for one peer', async () => {
  const rtc = useWebRTC({ signal: signalStub() })
  for (let index = 0; index < 256; index += 1) {
    await rtc.handleIce('peer-capped', { candidate: `candidate:stale-${index}` }, `stale-${index}`)
  }
  await rtc.handleIce('peer-capped', { candidate: 'candidate:fresh' }, 'fresh')

  await rtc.handleOffer('peer-capped', { type: 'offer', sdp: 'offer' }, 'fresh')

  assert.deepEqual(FakePeerConnection.instances[0].addedCandidates, [])
  rtc.close()
})

test('applies room TURN servers to the first peer connection', async () => {
  const rtc = useWebRTC({ signal: signalStub() })
  const turnServer = {
    urls: [
      'turn:arcade.example.com:3478?transport=udp',
      'turn:arcade.example.com:3478?transport=tcp',
    ],
    username: 'expires:peer-1',
    credential: 'temporary-credential',
  }

  rtc.setIceServers([turnServer])
  await rtc.startCall('peer-1', stream)

  assert.deepEqual(FakePeerConnection.instances[0].configuration, {
    iceServers: [
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'stun:stun.cloudflare.com:3478' },
      turnServer,
    ],
  })
  rtc.close()
})

test('closePeer removes ICE queued before peer creation', async () => {
  const rtc = useWebRTC({ signal: signalStub() })
  await rtc.handleIce('peer-1', { candidate: 'candidate:stale' })

  rtc.closePeer('peer-1')
  await rtc.handleOffer('peer-1', { type: 'offer', sdp: 'fresh-offer' })

  assert.deepEqual(FakePeerConnection.instances[0].addedCandidates, [])
  rtc.close()
})

test('close rebuilds the same peer ID with a fresh peer connection', async () => {
  const rtc = useWebRTC({ signal: signalStub() })
  await rtc.startCall('peer-1', stream)
  const firstPeer = FakePeerConnection.instances[0]

  rtc.close()
  await rtc.startCall('peer-1', stream)

  assert.equal(firstPeer.closed, true)
  assert.equal(FakePeerConnection.instances.length, 2)
  assert.notEqual(FakePeerConnection.instances[1], firstPeer)
  rtc.close()
})

test('does not answer stale negotiation after signaling closes', async () => {
  const sentAnswers = []
  const signal = signalStub()
  signal.sendAnswer = (peerId, answer) => sentAnswers.push({ peerId, answer })
  const rtc = useWebRTC({ signal })
  const remoteDescription = deferred()
  FakePeerConnection.nextRemoteDescriptionGate = remoteDescription.promise

  const offerPromise = rtc.handleOffer('peer-1', { type: 'offer', sdp: 'old-offer' })
  await Promise.resolve()
  rtc.close()
  remoteDescription.resolve()
  await offerPromise

  assert.deepEqual(sentAnswers, [])
})

test('reports an undeliverable offer so the host can retain its invite', async () => {
  const signal = signalStub()
  signal.sendOffer = () => false
  const rtc = useWebRTC({ signal })

  const started = await rtc.startCall('peer-1', stream)

  assert.equal(started, false)
  assert.equal(FakePeerConnection.instances[0].closed, true)
  rtc.close()
})

test('reports an invalid answer and does not leave the answer timeout disarmed', async () => {
  const failures = []
  let negotiationId
  const signal = signalStub()
  signal.sendOffer = (peerId, sdp, id) => { negotiationId = id; return true }
  const rtc = useWebRTC({
    signal,
    answerTimeoutMs: 5,
    onPeerFailure: (peerId, reason) => failures.push({ peerId, reason }),
  })
  await rtc.startCall('peer-invalid-answer', stream)
  FakePeerConnection.instances[0].remoteDescriptionError = new Error('invalid answer')

  await rtc.handleAnswer('peer-invalid-answer', { type: 'answer', sdp: 'bad' }, negotiationId)

  assert.equal(FakePeerConnection.instances[0].closed, true)
  assert.deepEqual(failures, [{ peerId: 'peer-invalid-answer', reason: 'answer-error' }])
  rtc.close()
})

test('answer timeout still closes a peer while remote SDP is pending', async () => {
  const failures = []
  let negotiationId
  const signal = signalStub()
  signal.sendOffer = (peerId, sdp, id) => { negotiationId = id; return true }
  const rtc = useWebRTC({
    signal,
    answerTimeoutMs: 5,
    onPeerFailure: (peerId, reason) => failures.push({ peerId, reason }),
  })
  await rtc.startCall('peer-pending-answer', stream)
  const peer = FakePeerConnection.instances[0]
  const gate = deferred()
  peer.remoteDescriptionGate = gate.promise
  const answerPromise = rtc.handleAnswer(
    'peer-pending-answer',
    { type: 'answer', sdp: 'pending' },
    negotiationId,
  )
  await delay(15)

  assert.equal(peer.closed, true)
  assert.deepEqual(failures, [{ peerId: 'peer-pending-answer', reason: 'answer-timeout' }])
  gate.resolve()
  await answerPromise
  rtc.close()
})

test('ignores an answer from an earlier retry negotiation', async () => {
  const offers = []
  const signal = signalStub()
  signal.sendOffer = (peerId, sdp, negotiationId) => {
    offers.push({ peerId, sdp, negotiationId })
    return true
  }
  const rtc = useWebRTC({ signal, answerTimeoutMs: 1_000 })

  await rtc.startCall('peer-retry', stream)
  const firstPeer = FakePeerConnection.instances[0]
  rtc.closePeer('peer-retry')
  await rtc.startCall('peer-retry', stream)
  const secondPeer = FakePeerConnection.instances[1]

  assert.notEqual(offers[0].negotiationId, offers[1].negotiationId)
  await rtc.handleAnswer('peer-retry', {
    type: 'answer',
    sdp: 'stale',
  }, offers[0].negotiationId)
  assert.equal(secondPeer.remoteDescription, null)
  assert.equal(firstPeer.closed, true)

  await rtc.handleAnswer('peer-retry', {
    type: 'answer',
    sdp: 'fresh',
  }, offers[1].negotiationId)
  assert.equal(secondPeer.remoteDescription.type, 'answer')
  assert.equal(secondPeer.remoteDescription.sdp, 'fresh')
  rtc.close()
})

test('reports a closed in-flight offer so a reconnect keeps the guest invite', async () => {
  const rtc = useWebRTC({ signal: signalStub() })
  const offerGate = deferred()
  FakePeerConnection.nextOfferGate = offerGate.promise

  const startPromise = rtc.startCall('peer-1', stream)
  await Promise.resolve()
  rtc.close()
  offerGate.resolve()

  assert.equal(await startPromise, false)
})

test('closes and reports the peer when an offer receives no answer', async () => {
  const failures = []
  const rtc = useWebRTC({
    signal: signalStub(),
    answerTimeoutMs: 5,
    onPeerFailure: (peerId, reason) => failures.push({ peerId, reason }),
  })

  await rtc.startCall('peer-timeout', stream)
  const peer = FakePeerConnection.instances[0]
  await delay(15)

  assert.equal(peer.closed, true)
  assert.deepEqual(failures, [{ peerId: 'peer-timeout', reason: 'answer-timeout' }])
  rtc.close()
})

test('closes and reports the peer when the connection fails', async () => {
  const failures = []
  const rtc = useWebRTC({
    signal: signalStub(),
    onPeerFailure: (peerId, reason) => failures.push({ peerId, reason }),
  })

  await rtc.startCall('peer-failed', stream)
  const peer = FakePeerConnection.instances[0]
  peer.connectionState = 'failed'
  peer.onconnectionstatechange()

  assert.equal(peer.closed, true)
  assert.deepEqual(failures, [{ peerId: 'peer-failed', reason: 'connection-failed' }])
  rtc.close()
})

test('closes and reports the peer when ICE fails', async () => {
  const failures = []
  const rtc = useWebRTC({
    signal: signalStub(),
    onPeerFailure: (peerId, reason) => failures.push({ peerId, reason }),
  })

  await rtc.startCall('peer-ice-failed', stream)
  const peer = FakePeerConnection.instances[0]
  peer.iceConnectionState = 'failed'
  peer.oniceconnectionstatechange()

  assert.equal(peer.closed, true)
  assert.deepEqual(failures, [{ peerId: 'peer-ice-failed', reason: 'ice-failed' }])
  rtc.close()
})

test('closes and reports a peer that stays disconnected past the grace period', async () => {
  const failures = []
  const rtc = useWebRTC({
    signal: signalStub(),
    answerTimeoutMs: 1_000,
    disconnectGraceMs: 5,
    onPeerFailure: (peerId, reason) => failures.push({ peerId, reason }),
  })

  try {
    await rtc.startCall('peer-disconnected', stream)
    const peer = FakePeerConnection.instances[0]
    peer.connectionState = 'disconnected'
    peer.onconnectionstatechange()
    await delay(15)

    assert.equal(peer.closed, true)
    assert.deepEqual(failures, [{
      peerId: 'peer-disconnected',
      reason: 'connection-disconnected',
    }])
  } finally {
    rtc.close()
  }
})

test('keeps a peer that reconnects within the disconnect grace period', async () => {
  const failures = []
  const rtc = useWebRTC({
    signal: signalStub(),
    answerTimeoutMs: 1_000,
    disconnectGraceMs: 10,
    onPeerFailure: (peerId, reason) => failures.push({ peerId, reason }),
  })

  try {
    await rtc.startCall('peer-recovered', stream)
    const peer = FakePeerConnection.instances[0]
    peer.connectionState = 'disconnected'
    peer.onconnectionstatechange()
    peer.connectionState = 'connected'
    peer.onconnectionstatechange()
    await delay(20)

    assert.equal(peer.closed, false)
    assert.deepEqual(failures, [])
  } finally {
    rtc.close()
  }
})

test('includes the peer ID in connection state notifications', async () => {
  const states = []
  const rtc = useWebRTC({
    signal: signalStub(),
    onStateChange: (state, peerId) => states.push({ state, peerId }),
  })

  await rtc.startCall('peer-state', stream)
  const peer = FakePeerConnection.instances[0]
  peer.connectionState = 'connected'
  peer.onconnectionstatechange()

  assert.deepEqual(states.at(-1), { state: 'connected', peerId: 'peer-state' })
  rtc.close()
})
