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
  static nextOfferGate = null

  constructor(configuration) {
    this.configuration = configuration
    this.remoteDescription = null
    this.addedCandidates = []
    this.channels = []
    this.closed = false
    this.remoteDescriptionGate = FakePeerConnection.nextRemoteDescriptionGate
    this.offerGate = FakePeerConnection.nextOfferGate
    FakePeerConnection.nextRemoteDescriptionGate = null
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

beforeEach(() => {
  FakePeerConnection.instances.length = 0
  FakePeerConnection.nextRemoteDescriptionGate = null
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

test('applies room TURN servers to the first peer connection', async () => {
  const rtc = useWebRTC({ signal: signalStub() })
  const turnServer = {
    urls: [
      'turn:arcade.abcds.de:3478?transport=udp',
      'turn:arcade.abcds.de:3478?transport=tcp',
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
