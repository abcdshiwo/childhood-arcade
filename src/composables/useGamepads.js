import { ref, unref, onMounted, onBeforeUnmount } from 'vue'
import { DEFAULT_GAMEPAD, useInputMapping } from './useInputMapping.js'

const STICK_ENGAGE = 0.45
const STICK_RELEASE = 0.30

export function formatGamepadLabel(rawId, index = 0) {
  const cleaned = String(rawId || '')
    .replace(/\s*\([^)]*(?:STANDARD GAMEPAD|Vendor:|Product:)[^)]*\)\s*/gi, ' ')
    .trim()
  return cleaned || `手柄 #${Number(index) + 1}`
}

export function summarizeConnectedPads(rawPads = []) {
  const out = []
  for (const pad of rawPads || []) {
    if (!pad || pad.connected === false) continue
    out.push({
      index: pad.index,
      id: pad.id || '',
      label: formatGamepadLabel(pad.id, pad.index),
    })
  }
  return out.sort((a, b) => a.index - b.index)
}

function resolveOption(option) {
  return typeof option === 'function' ? option() : unref(option)
}

export function createGamepadPoller({
  getPads = () => navigator.getGamepads?.() || [],
  getGamepadMap = () => DEFAULT_GAMEPAD,
  getMode = () => 'native',
  getGuestPadIndex = () => null,
  onButton = null,
  onMenuToggle = null,
} = {}) {
  const connected = ref(false)
  const padCount = ref(0)
  const connectedPads = ref([])

  const menuLatched = new Map() // padIndex -> boolean
  const activeButtons = new Set()
  const stickState = { left: false, right: false, up: false, down: false }

  function releaseAllActiveButtons() {
    for (const btn of [...activeButtons]) {
      activeButtons.delete(btn)
      onButton?.('up', btn)
    }
    stickState.left = false
    stickState.right = false
    stickState.up = false
    stickState.down = false
  }

  function updatePadSummaries(pads) {
    const nextSummary = summarizeConnectedPads(pads)
    padCount.value = nextSummary.length
    connected.value = nextSummary.length > 0
    const prev = connectedPads.value
    const same =
      prev.length === nextSummary.length &&
      prev.every((item, i) => item.index === nextSummary[i].index && item.id === nextSummary[i].id)
    if (!same) connectedPads.value = nextSummary
  }

  function step() {
    const raw = getPads() || []
    const pads = Array.from(raw).filter((p) => p && p.connected !== false)
    updatePadSummaries(pads)

    // Detect Guide/Home (button 16) or L3+R3 (buttons 10+11) menu chord on any pad
    const seenIndices = new Set()
    for (const pad of pads) {
      seenIndices.add(pad.index)
      const guide = Boolean(pad.buttons?.[16]?.pressed)
      const l3r3 = Boolean(pad.buttons?.[10]?.pressed && pad.buttons?.[11]?.pressed)
      const chord = guide || l3r3
      if (chord && !menuLatched.get(pad.index)) {
        menuLatched.set(pad.index, true)
        onMenuToggle?.(pad.index)
      } else if (!chord && menuLatched.get(pad.index)) {
        menuLatched.set(pad.index, false)
      }
    }
    for (const idx of [...menuLatched.keys()]) {
      if (!seenIndices.has(idx)) menuLatched.delete(idx)
    }

    const mode = resolveOption(getMode) || 'native'
    if (mode !== 'guest') {
      if (activeButtons.size > 0) releaseAllActiveButtons()
      return
    }

    const preferredIdx = resolveOption(getGuestPadIndex)
    const guestPad =
      (Number.isInteger(preferredIdx) && pads.find((p) => p.index === preferredIdx)) ||
      pads[0] ||
      null

    if (!guestPad) {
      if (activeButtons.size > 0) releaseAllActiveButtons()
      return
    }

    const ax = Number(guestPad.axes?.[0] || 0)
    const ay = Number(guestPad.axes?.[1] || 0)
    stickState.left = stickState.left ? ax <= -STICK_RELEASE : ax <= -STICK_ENGAGE
    stickState.right = stickState.right ? ax >= STICK_RELEASE : ax >= STICK_ENGAGE
    stickState.up = stickState.up ? ay <= -STICK_RELEASE : ay <= -STICK_ENGAGE
    stickState.down = stickState.down ? ay >= STICK_RELEASE : ay >= STICK_ENGAGE

    const gpMap = getGamepadMap() || DEFAULT_GAMEPAD
    const nextPressed = new Set()
    for (const [btnName, btnIdx] of Object.entries(gpMap)) {
      if (typeof btnIdx === 'number' && guestPad.buttons?.[btnIdx]?.pressed) {
        nextPressed.add(btnName)
      }
    }
    for (const dir of ['left', 'right', 'up', 'down']) {
      if (stickState[dir]) nextPressed.add(dir)
    }

    for (const prevBtn of [...activeButtons]) {
      if (!nextPressed.has(prevBtn)) {
        activeButtons.delete(prevBtn)
        onButton?.('up', prevBtn)
      }
    }
    for (const nextBtn of nextPressed) {
      if (!activeButtons.has(nextBtn)) {
        activeButtons.add(nextBtn)
        onButton?.('down', nextBtn)
      }
    }
  }

  return {
    connected,
    padCount,
    connectedPads,
    step,
    releaseAllActiveButtons,
  }
}

export function useConnectedGamepads() {
  const pads = ref([])
  function refresh() {
    if (typeof navigator === 'undefined') return
    pads.value = summarizeConnectedPads(navigator.getGamepads?.() || [])
  }
  onMounted(() => {
    refresh()
    window.addEventListener('gamepadconnected', refresh)
    window.addEventListener('gamepaddisconnected', refresh)
  })
  onBeforeUnmount(() => {
    window.removeEventListener('gamepadconnected', refresh)
    window.removeEventListener('gamepaddisconnected', refresh)
  })
  return { connectedPads: pads, refresh }
}

/**
 * Mode-aware Gamepad polling hook:
 * - 'native' (Solo / Host gameplay): RetroArch rwebpad handles retropad inputs
 *   natively (zero duplicate KeyboardEvent dispatch); only watches Guide / L3+R3
 *   menu chord.
 * - 'guest' (Netplay Guest): polls buttons + left analog stick with hysteresis
 *   and forwards retropad transitions via `onButton`.
 * - 'paused' (In-game overlay open): releases active guest buttons and yields
 *   directional navigation to `useGamepadUiNav`.
 */
export function useGamepads({
  mode = 'native',
  guestPadIndex = null,
  onButton = null,
  onMenuToggle = null,
} = {}) {
  const { mapping } = useInputMapping()
  const poller = createGamepadPoller({
    getPads: () => (typeof navigator !== 'undefined' ? navigator.getGamepads?.() || [] : []),
    getGamepadMap: () => mapping.value?.players?.[1]?.gamepad || mapping.value?.gamepad || DEFAULT_GAMEPAD,
    getMode: () => resolveOption(mode),
    getGuestPadIndex: () => resolveOption(guestPadIndex),
    onButton,
    onMenuToggle,
  })

  let rafId = null
  function loop() {
    poller.step()
    rafId = requestAnimationFrame(loop)
  }
  function start() {
    if (!rafId && typeof requestAnimationFrame === 'function') {
      rafId = requestAnimationFrame(loop)
    }
  }
  function stop() {
    if (rafId && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(rafId)
      rafId = null
    }
    poller.releaseAllActiveButtons()
  }

  if (typeof window !== 'undefined') {
    const onConnect = () => {
      poller.step()
      start()
    }
    const onDisconnect = () => poller.step()
    window.addEventListener('gamepadconnected', onConnect)
    window.addEventListener('gamepaddisconnected', onDisconnect)
    start()

    onBeforeUnmount(() => {
      stop()
      window.removeEventListener('gamepadconnected', onConnect)
      window.removeEventListener('gamepaddisconnected', onDisconnect)
    })
  }

  return {
    connected: poller.connected,
    padCount: poller.padCount,
    connectedPads: poller.connectedPads,
  }
}
