// Thin WebSocket client for /api/rooms/:code/ws. Exposes an on/off event bus
// so Player.vue can hook 'welcome', 'peer-joined', 'peer-left', 'chat',
// 'offer', 'answer', 'ice', 'room-closed' without caring about wire format.

import { ref } from 'vue'

const WS_CLIENT_ID_KEY = 'arcade:ws-client-id'

function generateClientId() {
  try {
    if (typeof globalThis.crypto?.randomUUID === 'function') {
      return globalThis.crypto.randomUUID()
    }
  } catch {}
  return `tab-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

function resolveTabClientId(explicitClientId = '') {
  const trimmed = typeof explicitClientId === 'string' ? explicitClientId.trim().slice(0, 64) : ''
  if (trimmed) return trimmed
  try {
    if (typeof sessionStorage !== 'undefined' && typeof sessionStorage?.getItem === 'function') {
      const stored = sessionStorage.getItem(WS_CLIENT_ID_KEY)
      if (stored && stored.trim()) return stored.trim().slice(0, 64)
      const created = generateClientId()
      if (typeof sessionStorage?.setItem === 'function') {
        sessionStorage.setItem(WS_CLIENT_ID_KEY, created)
      }
      return created
    }
  } catch {}
  return generateClientId()
}

export function useRoomSignal({ code, password = '', clientId = '' }) {
  const connected = ref(false)
  const listeners = new Map()   // event → Set<fn>
  const tabClientId = resolveTabClientId(clientId)
  let ws = null
  let closedByUs = false
  let reconnectTimer = null
  let visibilityAttached = false

  function on(event, fn) {
    let s = listeners.get(event)
    if (!s) { s = new Set(); listeners.set(event, s) }
    s.add(fn)
    return () => s.delete(fn)
  }
  function emit(event, msg) {
    const s = listeners.get(event)
    if (s) for (const fn of s) { try { fn(msg) } catch (e) { console.warn('[signal] handler error', e) } }
  }

  function send(msg) {
    if (!ws || ws.readyState !== WebSocket.OPEN) return false
    try { ws.send(JSON.stringify(msg)); return true } catch { return false }
  }

  function onVisibilityChange() {
    if (
      typeof document !== 'undefined' &&
      document.visibilityState === 'visible' &&
      !closedByUs &&
      !ws
    ) {
      if (reconnectTimer) {
        clearTimeout(reconnectTimer)
        reconnectTimer = null
      }
      connect()
    }
  }

  function attachVisibilityWakeup() {
    if (
      visibilityAttached ||
      typeof document === 'undefined' ||
      typeof document.addEventListener !== 'function'
    ) {
      return
    }
    document.addEventListener('visibilitychange', onVisibilityChange)
    visibilityAttached = true
  }

  function detachVisibilityWakeup() {
    if (
      !visibilityAttached ||
      typeof document === 'undefined' ||
      typeof document.removeEventListener !== 'function'
    ) {
      return
    }
    document.removeEventListener('visibilitychange', onVisibilityChange)
    visibilityAttached = false
  }

  function connect() {
    if (ws) return
    closedByUs = false
    attachVisibilityWakeup()
    const proto = location.protocol === 'https:' ? 'wss' : 'ws'
    const params = new URLSearchParams()
    if (password) params.set('password', password)
    if (tabClientId) params.set('clientId', tabClientId)
    const qs = params.toString()
    const url = `${proto}://${location.host}/api/rooms/${encodeURIComponent(code)}/ws${qs ? `?${qs}` : ''}`
    ws = new WebSocket(url)

    ws.onopen = () => {
      connected.value = true
    }
    ws.onmessage = (evt) => {
      let msg
      try { msg = JSON.parse(evt.data) } catch { return }
      if (!msg || typeof msg.type !== 'string') return
      if (msg.type === 'error') {
        // Terminal server rejection (bad-password, room-not-found, netplay-disabled):
        // mark closed so onclose does not spin in a 2-second reconnect storm.
        closedByUs = true
        if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null }
      }
      emit(msg.type, msg)
    }
    ws.onclose = (evt) => {
      connected.value = false
      ws = null
      if (evt?.code === 4000) {
        closedByUs = true
        if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null }
        detachVisibilityWakeup()
        emit('superseded', { reason: evt?.reason || 'superseded' })
        return
      }
      emit('closed', {})
      if (!closedByUs) {
        // Soft auto-reconnect after 2s (handles transient network / mobile background blips)
        reconnectTimer = setTimeout(() => { reconnectTimer = null; connect() }, 2000)
      }
    }
    ws.onerror = () => {
      // Error path ultimately triggers onclose; intentionally no duplicate retry here.
    }
  }

  function close() {
    closedByUs = true
    detachVisibilityWakeup()
    if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null }
    if (ws) {
      try { ws.close() } catch {}
      ws = null
    }
    connected.value = false
  }

  function sendChat(text) {
    if (!text) return
    send({ type: 'chat', text: String(text).slice(0, 500) })
  }
  function sendOffer(toPeerId, sdp, negotiationId = null) {
    return send({ type: 'offer', to: toPeerId, sdp, ...(negotiationId ? { negotiationId } : {}) })
  }
  function sendAnswer(toPeerId, sdp, negotiationId = null) {
    return send({ type: 'answer', to: toPeerId, sdp, ...(negotiationId ? { negotiationId } : {}) })
  }
  function sendIce(toPeerId, candidate, negotiationId = null) {
    return send({ type: 'ice', to: toPeerId, candidate, ...(negotiationId ? { negotiationId } : {}) })
  }
  function assignP2(peerId = null) {
    return send({ type: 'assign-p2', peerId: peerId ?? null })
  }
  function claimP2() {
    return send({ type: 'claim-p2' })
  }
  function releaseP2() {
    return send({ type: 'release-p2' })
  }

  return {
    connected,
    on,
    connect,
    close,
    send,
    sendChat,
    sendOffer,
    sendAnswer,
    sendIce,
    assignP2,
    claimP2,
    releaseP2,
  }
}
