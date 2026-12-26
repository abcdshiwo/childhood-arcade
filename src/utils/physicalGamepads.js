// Masks native `navigator.getGamepads()` with idle controller snapshots while
// an in-game modal/popover/drawer is open so Emscripten's `_emscripten_sample_gamepad_data()`
// (RetroArch `rwebpad`) does not drive live gameplay behind open UI overlays,
// while `readPhysicalGamepads()` still reads real physical button/axis states.

const UNMASKED_GETTER = Symbol('unmaskedGetGamepads')
const activeMaskTokens = new Set()

function toIdlePad(pad) {
  if (!pad) return null
  return {
    id: pad.id || '',
    index: pad.index ?? 0,
    connected: pad.connected !== false,
    mapping: pad.mapping || 'standard',
    timestamp: pad.timestamp || 0,
    axes: Array.isArray(pad.axes) ? pad.axes.map(() => 0) : [0, 0, 0, 0],
    buttons: Array.isArray(pad.buttons)
      ? pad.buttons.map(() => ({ pressed: false, touched: false, value: 0 }))
      : [],
  }
}

export function readPhysicalGamepads(
  nav = typeof navigator !== 'undefined' ? navigator : null,
) {
  if (!nav || typeof nav.getGamepads !== 'function') return []
  const rawGetter = nav.getGamepads[UNMASKED_GETTER] || nav.getGamepads
  try {
    return Array.from(rawGetter.call(nav) || [])
  } catch {
    return []
  }
}

export function setNativeGamepadMask(
  token,
  masked,
  nav = typeof navigator !== 'undefined' ? navigator : null,
) {
  if (!token) return
  if (masked) activeMaskTokens.add(token)
  else activeMaskTokens.delete(token)

  if (!nav || typeof nav.getGamepads !== 'function') return
  const shouldMask = activeMaskTokens.size > 0
  const currentlyMasked = Boolean(nav.getGamepads[UNMASKED_GETTER])

  if (shouldMask && !currentlyMasked) {
    const original = nav.getGamepads
    const maskedGetter = function maskedGetGamepads() {
      let pads = []
      try {
        pads = Array.from(original.call(nav) || [])
      } catch {
        return []
      }
      return pads.map((pad) => (pad && pad.connected !== false ? toIdlePad(pad) : pad))
    }
    maskedGetter[UNMASKED_GETTER] = original
    try {
      Object.defineProperty(nav, 'getGamepads', {
        value: maskedGetter,
        configurable: true,
        writable: true,
      })
    } catch {
      try {
        nav.getGamepads = maskedGetter
      } catch {}
    }
  } else if (!shouldMask && currentlyMasked) {
    const original = nav.getGamepads[UNMASKED_GETTER]
    try {
      Object.defineProperty(nav, 'getGamepads', {
        value: original,
        configurable: true,
        writable: true,
      })
    } catch {
      try {
        nav.getGamepads = original
      } catch {}
    }
  }
}
