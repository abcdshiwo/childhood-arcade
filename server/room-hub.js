// In-memory room hub. Tracks live peers + their websockets, exclusive 2P seat
// ownership (`p2PeerId`), and routes signaling traffic between peers.

import { nanoid } from 'nanoid'

// roomCode -> { code, hostUserId, allowPlay, p2PeerId, peers: Map<peerId, Peer>, chatHistory: [...] }
const rooms = new Map()

function send(ws, msg) {
  try { ws.send(JSON.stringify(msg)) } catch {}
}

function broadcastSeatState(room) {
  const payload = {
    type: 'seat-updated',
    p2PeerId: room.p2PeerId,
    allowPlay: room.allowPlay,
  }
  for (const peer of room.peers.values()) {
    send(peer.ws, payload)
  }
}

export function ensureRoom(code, row) {
  let r = rooms.get(code)
  const allowPlay = row?.allowPlay === undefined ? true : Boolean(row.allowPlay)
  if (!r) {
    r = {
      code,
      hostUserId: row.hostUserId,
      allowPlay,
      p2PeerId: null,
      peers: new Map(),
      chatHistory: [],
    }
    rooms.set(code, r)
  } else {
    r.allowPlay = allowPlay
    if (!allowPlay) r.p2PeerId = null
  }
  return r
}

export function setRoomAllowPlay(code, allowPlay) {
  const room = rooms.get(code)
  if (!room) return
  const nextAllow = Boolean(allowPlay)
  const changed = room.allowPlay !== nextAllow || (!nextAllow && room.p2PeerId !== null)
  room.allowPlay = nextAllow
  if (!nextAllow) {
    room.p2PeerId = null
  }
  if (changed) {
    broadcastSeatState(room)
  }
}

export function isHostOnline(code) {
  const room = rooms.get(code)
  if (!room) return false
  for (const p of room.peers.values()) if (p.isHost) return true
  return false
}

export function getOnlinePeerCount(code) {
  const room = rooms.get(code)
  return room ? room.peers.size : 0
}

export function addPeer(code, { user, ws, iceServers = [], clientId = null }) {
  const room = rooms.get(code)
  if (!room) return null

  const normalizedClientId =
    typeof clientId === 'string' && clientId.trim() ? clientId.trim().slice(0, 64) : null

  for (const existing of [...room.peers.values()]) {
    const sameTabClient = Boolean(normalizedClientId && existing.clientId === normalizedClientId)
    const legacySameUser = Boolean(
      !normalizedClientId && !existing.clientId && user?.id && existing.userId === user.id,
    )
    if (sameTabClient || legacySameUser) {
      try { existing.ws.close(4000, 'superseded') } catch {}
      removePeer(code, existing.id)
    }
  }

  const peerId = nanoid(8)
  const userId = user?.id ?? null
  const activeHost = [...room.peers.values()].find((p) => p.isHost)
  const isHost = Boolean(userId != null && userId === room.hostUserId && !activeHost)
  const isGuest = !userId
  const baseName = user?.username ?? `访客-${peerId.slice(0, 4)}`
  let username = baseName
  if (!isHost && user?.username) {
    const sameAccountCount = [...room.peers.values()].filter((p) => p.userId === userId).length
    if (sameAccountCount === 1) username = `${baseName} (2P)`
    else if (sameAccountCount > 1) username = `${baseName} (${sameAccountCount + 1}P)`
  }
  const peer = { id: peerId, userId, username, isHost, isGuest, clientId: normalizedClientId, ws }
  room.peers.set(peerId, peer)

  // Auto-seat the first joining non-host player into P2 when play is enabled
  // and the 2P seat is currently vacant. Subsequent visitors enter as spectators.
  if (
    !isHost &&
    room.allowPlay !== false &&
    (!room.p2PeerId || !room.peers.has(room.p2PeerId))
  ) {
    room.p2PeerId = peerId
  }

  send(ws, {
    type: 'welcome',
    peerId,
    isHost,
    allowPlay: room.allowPlay,
    p2PeerId: room.p2PeerId,
    peers: [...room.peers.values()].map(summary),
    chat: room.chatHistory.slice(-50),
    iceServers: publicIceServers(iceServers),
  })

  for (const other of room.peers.values()) {
    if (other.id === peerId) continue
    send(other.ws, {
      type: 'peer-joined',
      peer: summary(peer),
      p2PeerId: room.p2PeerId,
      allowPlay: room.allowPlay,
    })
  }
  return peer
}

export function removePeer(code, peerId) {
  const room = rooms.get(code)
  if (!room) return
  const gone = room.peers.get(peerId)
  if (!gone) return
  room.peers.delete(peerId)

  if (room.p2PeerId === peerId) {
    room.p2PeerId = null
  }

  for (const other of room.peers.values()) {
    send(other.ws, {
      type: 'peer-left',
      peerId,
      wasHost: gone.isHost,
      reconnecting: gone.isHost,
      p2PeerId: room.p2PeerId,
      allowPlay: room.allowPlay,
    })
  }

  if (room.peers.size === 0) rooms.delete(code)
}

export function relay(code, fromPeerId, msg) {
  const room = rooms.get(code)
  if (!room) return
  const from = room.peers.get(fromPeerId)
  if (!from) return

  switch (msg.type) {
    case 'chat': {
      const text = String(msg.text || '').slice(0, 500)
      if (!text) return
      const entry = { from: from.id, fromName: from.username, text, at: Date.now() }
      room.chatHistory.push(entry)
      if (room.chatHistory.length > 200) room.chatHistory.shift()
      for (const peer of room.peers.values()) {
        send(peer.ws, { type: 'chat', ...entry })
      }
      return
    }
    case 'assign-p2': {
      if (!from.isHost) return
      if (msg.peerId === null || msg.peerId === '') {
        if (room.p2PeerId !== null) {
          room.p2PeerId = null
          broadcastSeatState(room)
        }
        return
      }
      if (room.allowPlay === false) return
      const targetId = String(msg.peerId)
      const target = room.peers.get(targetId)
      if (!target || target.isHost) return
      if (room.p2PeerId !== targetId) {
        room.p2PeerId = targetId
        broadcastSeatState(room)
      }
      return
    }
    case 'claim-p2': {
      if (from.isHost || room.allowPlay === false) return
      if (room.p2PeerId && room.peers.has(room.p2PeerId)) return
      room.p2PeerId = from.id
      broadcastSeatState(room)
      return
    }
    case 'release-p2': {
      if (room.p2PeerId !== from.id) return
      room.p2PeerId = null
      broadcastSeatState(room)
      return
    }
    case 'offer':
    case 'answer':
    case 'ice': {
      const target = room.peers.get(msg.to)
      if (!target) return
      const fwd = { ...msg, from: from.id }
      delete fwd.to
      send(target.ws, fwd)
      return
    }
    default:
      return
  }
}

function publicIceServers(iceServers) {
  if (!Array.isArray(iceServers)) return []
  return iceServers.map((server) => ({
    urls: Array.isArray(server.urls) ? [...server.urls] : server.urls,
    username: server.username,
    credential: server.credential,
  }))
}

function summary(peer) {
  return {
    id: peer.id,
    userId: peer.userId,
    username: peer.username,
    isHost: peer.isHost,
    isGuest: !!peer.isGuest,
  }
}
