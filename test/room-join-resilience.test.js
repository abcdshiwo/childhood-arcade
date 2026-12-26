import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { after } from 'node:test'

import { Hono } from 'hono'

const fixtureDir = mkdtempSync(join(tmpdir(), 'arcade-room-join-resilience-'))
const dbPath = join(fixtureDir, 'app.db')
const assetRoot = join(fixtureDir, 'library-assets')
const coresDir = join(fixtureDir, 'cores')
const biosDir = join(fixtureDir, 'bios')

mkdirSync(coresDir, { recursive: true })
mkdirSync(join(biosDir, 'arcade'), { recursive: true })
writeFileSync(join(coresDir, 'fceumm.js'), 'console.log("fceumm")\n')
writeFileSync(join(coresDir, 'fceumm.wasm'), Buffer.from([0x00, 0x61, 0x73, 0x6d]))

process.env.DB_PATH = dbPath
process.env.LIBRARY_ASSET_ROOT = assetRoot
process.env.CORES_DIR = coresDir
process.env.BIOS_DIR = biosDir
process.env.SAVES_DIR = join(fixtureDir, 'saves')

const [
  { db, runMigrations },
  { authRoutes },
  { romRoutes },
  { roomRoutes },
  hub,
  { useRoomSignal },
  { useWebRTC },
] = await Promise.all([
  import('../server/db/index.js'),
  import('../server/routes/auth.js'),
  import('../server/routes/roms.js'),
  import('../server/routes/rooms.js'),
  import('../server/room-hub.js'),
  import('../src/composables/useRoomSignal.js'),
  import('../src/composables/useWebRTC.js'),
])

runMigrations()

const app = new Hono()
app.route('/api/auth', authRoutes)
app.route('/api/roms', romRoutes)
app.route('/api/rooms', roomRoutes)

after(() => {
  db.$client?.close?.()
  rmSync(fixtureDir, { recursive: true, force: true })
})

function fakeWs() {
  const messages = []
  const closedWith = []
  return {
    messages,
    closedWith,
    send(raw) {
      messages.push(JSON.parse(raw))
    },
    close(code, reason) {
      closedWith.push({ code, reason })
    },
  }
}

function extractCookie(res) {
  return (res.headers.get('set-cookie') || '').split(';')[0]
}

test('two tabs or devices logged into the same account coexist as 1P Host + 2P Guest without kicking each other, while same-tab refresh supersedes cleanly', () => {
  const code = 'SAME01'
  hub.ensureRoom(code, { hostUserId: 1, allowPlay: true })

  const tab1Ws = fakeWs()
  const tab2Ws = fakeWs()
  const tab1RefreshWs = fakeWs()

  try {
    // Tab 1 (admin, clientId = tab-1) joins -> becomes 1P Host
    const hostPeer = hub.addPeer(code, {
      user: { id: 1, username: 'admin' },
      ws: tab1Ws,
      clientId: 'tab-1',
    })
    assert.equal(hostPeer.isHost, true)

    // Tab 2 or second device (also logged in as admin, clientId = tab-2) joins ->
    // MUST NOT close/kick Tab 1, and joins as 2P Guest!
    const secondPeer = hub.addPeer(code, {
      user: { id: 1, username: 'admin' },
      ws: tab2Ws,
      clientId: 'tab-2',
    })
    assert.equal(tab1Ws.closedWith.length, 0, 'Host tab must NOT be kicked by second tab/device')
    assert.equal(secondPeer.isHost, false, 'Second tab/device with same userId joins as 2P Guest')
    assert.equal(hub.getOnlinePeerCount(code), 2)
    assert.equal(tab2Ws.messages[0].p2PeerId, secondPeer.id)

    // Refreshing Tab 1 (same clientId = tab-1) supersedes ONLY Tab 1's old socket and restores Host!
    const refreshedHost = hub.addPeer(code, {
      user: { id: 1, username: 'admin' },
      ws: tab1RefreshWs,
      clientId: 'tab-1',
    })
    assert.equal(tab1Ws.closedWith.length, 1)
    assert.equal(tab1Ws.closedWith[0].code, 4000)
    assert.equal(tab2Ws.closedWith.length, 0, '2P Guest tab remains undisturbed')
    assert.equal(refreshedHost.isHost, true)
    assert.equal(hub.getOnlinePeerCount(code), 2)
  } finally {
    for (const ws of [tab1Ws, tab2Ws, tab1RefreshWs]) {
      const welcome = ws.messages.find((m) => m.type === 'welcome')
      if (welcome?.peerId) hub.removePeer(code, welcome.peerId)
    }
  }
})

test('useRoomSignal attaches per-tab clientId and stops reconnecting when closed with code 4000 (superseded)', async () => {
  const origWs = globalThis.WebSocket
  const origLoc = globalThis.location
  const instances = []

  class MockWs {
    static OPEN = 1
    constructor(url) {
      this.url = url
      this.readyState = 1
      instances.push(this)
    }
    send() {}
    close() {}
  }
  globalThis.WebSocket = MockWs
  globalThis.location = { protocol: 'http:', host: '127.0.0.1:3000' }

  try {
    const sig = useRoomSignal({ code: 'SAME01' })
    sig.connect()
    assert.equal(instances.length, 1)
    assert.match(instances[0].url, /[?&]clientId=[^&]+/)

    // Server closes socket with 4000 ('superseded') -> must NOT reconnect and start a kick loop!
    const supersededEvents = []
    sig.on('superseded', (evt) => supersededEvents.push(evt))
    instances[0].onclose?.({ code: 4000, reason: 'superseded' })
    await new Promise((r) => setTimeout(r, 40))
    assert.equal(instances.length, 1)
    assert.equal(supersededEvents.length, 1)
    sig.close()

    // Terminal server error frame ('bad-password' / 'room-not-found') must also NOT reconnect-loop!
    const sigErr = useRoomSignal({ code: 'SAME01' })
    sigErr.connect()
    assert.equal(instances.length, 2)
    instances[1].onmessage?.({ data: JSON.stringify({ type: 'error', reason: 'bad-password' }) })
    instances[1].onclose?.({ code: 1000, reason: '' })
    await new Promise((r) => setTimeout(r, 40))
    assert.equal(instances.length, 2)
    sigErr.close()
  } finally {
    globalThis.WebSocket = origWs
    globalThis.location = origLoc
  }
})

test('POST /api/rooms/:code/join allows guest to enter an open room lobby before host WS connects, and lets host re-enter own password room seamlessly', async () => {
  const loginRes = await app.request('http://127.0.0.1:3000/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: 'admin123' }),
  })
  const adminCookie = extractCookie(loginRes)

  const form = new FormData()
  form.append('file', new File([Buffer.from('NES-CONTRA')], 'contra_room.nes'))
  form.append('title', '魂斗罗联机')
  form.append('platform', 'nes')
  form.append('isPublic', 'true')
  const upRes = await app.request('http://127.0.0.1:3000/api/roms/upload', {
    method: 'POST',
    headers: { Cookie: adminCookie },
    body: form,
  })
  const rom = await upRes.json()

  const createRes = await app.request('http://127.0.0.1:3000/api/rooms', {
    method: 'POST',
    headers: { Cookie: adminCookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: '微信分享房间', romId: rom.id, isPublic: true }),
  })
  assert.equal(createRes.status, 200)
  const room = await createRes.json()

  // Host switched to WeChat to paste room code before WS connected (isHostOnline === false):
  // Friend joining via room code MUST succeed (200) instead of 503 hostOffline blockade!
  const guestJoinRes = await app.request(`http://127.0.0.1:3000/api/rooms/${room.code}/join`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: '' }),
  })
  assert.equal(guestJoinRes.status, 200, await guestJoinRes.clone().text())
  const joined = await guestJoinRes.json()
  assert.equal(joined.code, room.code)
  assert.equal(joined.hostOnline, false)

  // Password-protected room: host can re-enter from "我主持的" without re-typing password,
  // while anonymous guest gets 401 needsPassword until providing the right password.
  const pwRoomRes = await app.request('http://127.0.0.1:3000/api/rooms', {
    method: 'POST',
    headers: { Cookie: adminCookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: '密码开黑房', romId: rom.id, isPublic: true, password: '2p-secret' }),
  })
  assert.equal(pwRoomRes.status, 200)
  const pwRoom = await pwRoomRes.json()

  const hostResumeRes = await app.request(`http://127.0.0.1:3000/api/rooms/${pwRoom.code}/join`, {
    method: 'POST',
    headers: { Cookie: adminCookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: '' }),
  })
  assert.equal(hostResumeRes.status, 200, 'Host re-entering own password room must succeed')

  const guestNoPwRes = await app.request(`http://127.0.0.1:3000/api/rooms/${pwRoom.code}/join`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: '' }),
  })
  assert.equal(guestNoPwRes.status, 401)
  assert.equal((await guestNoPwRes.json()).needsPassword, true)

  const guestWithPwRes = await app.request(`http://127.0.0.1:3000/api/rooms/${pwRoom.code}/join`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: '2p-secret' }),
  })
  assert.equal(guestWithPwRes.status, 200)
})

test('useWebRTC fires onRemoteStream once for dual-track (video + audio) MediaStream so video playback is not reset', async () => {
  const origPc = globalThis.RTCPeerConnection
  const origSdp = globalThis.RTCSessionDescription
  const pcs = []

  class MockPc {
    constructor() {
      pcs.push(this)
    }
    async setRemoteDescription() {}
    async createAnswer() { return { type: 'answer', sdp: 'a' } }
    async setLocalDescription() {}
    close() {}
  }

  globalThis.RTCPeerConnection = MockPc
  globalThis.RTCSessionDescription = class {
    constructor(d) { Object.assign(this, d) }
  }

  const receivedStreams = []
  try {
    const rtc = useWebRTC({
      signal: { sendIce() {}, sendOffer() { return true }, sendAnswer() {} },
      onRemoteStream: (stream, peerId) => receivedStreams.push({ stream, peerId }),
    })

    await rtc.handleOffer('host-peer', { type: 'offer', sdp: 'o' }, '1710000000000-1')
    const sharedStream = {
      id: 'stream-1',
      tracks: [{ id: 'v1', kind: 'video' }, { id: 'a1', kind: 'audio' }],
      getTracks() { return this.tracks },
      addTrack(t) { this.tracks.push(t) },
    }
    // Simulate browser firing ontrack twice (once for video, once for audio) on the same MediaStream
    pcs[0].ontrack?.({ track: sharedStream.tracks[0], streams: [sharedStream] })
    pcs[0].ontrack?.({ track: sharedStream.tracks[1], streams: [sharedStream] })

    assert.equal(receivedStreams.length, 1, 'onRemoteStream must only fire once per MediaStream')
    assert.equal(receivedStreams[0].stream, sharedStream)
    assert.equal(receivedStreams[0].peerId, 'host-peer')
    rtc.close()
  } finally {
    globalThis.RTCPeerConnection = origPc
    globalThis.RTCSessionDescription = origSdp
  }
})
