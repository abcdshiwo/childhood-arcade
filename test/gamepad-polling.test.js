import assert from 'node:assert/strict'
import test from 'node:test'

import { DEFAULT_GAMEPAD } from '../src/composables/useInputMapping.js'
import { createGamepadPoller, formatGamepadLabel } from '../src/composables/useGamepads.js'
import { readPhysicalGamepads, setNativeGamepadMask } from '../src/utils/physicalGamepads.js'

function makePad(index, { buttons = {}, axes = [0, 0], id = 'Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 02fd)' } = {}) {
  const btnArray = Array.from({ length: 17 }, (_, i) => ({
    pressed: Boolean(buttons[i]),
    value: buttons[i] ? 1 : 0,
  }))
  return { index, id, connected: true, buttons: btnArray, axes }
}

test('formatGamepadLabel strips verbose W3C standard vendor suffix cleanly', () => {
  assert.equal(
    formatGamepadLabel('Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 02fd)', 0),
    'Xbox Wireless Controller',
  )
  assert.equal(formatGamepadLabel('', 1), '手柄 #2')
})

test('setNativeGamepadMask feeds idle snapshots to Emscripten navigator.getGamepads while preserving readPhysicalGamepads (C4)', () => {
  const fakeNav = {
    getGamepads: () => [makePad(0, { buttons: { 0: true, 12: true }, axes: [0.8, -0.7] })],
  }
  const token = Symbol('test-overlay')

  try {
    setNativeGamepadMask(token, true, fakeNav)

    // Emscripten / RetroArch rwebpad reads navigator.getGamepads() directly -> sees idle pad!
    const maskedPads = fakeNav.getGamepads()
    assert.equal(maskedPads.length, 1)
    assert.equal(maskedPads[0].buttons[0].pressed, false)
    assert.equal(maskedPads[0].buttons[12].pressed, false)
    assert.deepEqual(maskedPads[0].axes, [0, 0])

    // UI navigation, menu chord poller, and InputSettings read live physical pads!
    const livePads = readPhysicalGamepads(fakeNav)
    assert.equal(livePads[0].buttons[0].pressed, true)
    assert.equal(livePads[0].buttons[12].pressed, true)
    assert.deepEqual(livePads[0].axes, [0.8, -0.7])
  } finally {
    setNativeGamepadMask(token, false, fakeNav)
  }

  const restored = fakeNav.getGamepads()
  assert.equal(restored[0].buttons[0].pressed, true)
})

test('native mode dispatches zero synthetic retropad button events while latching Guide and L3+R3 menu chords', () => {
  let pads = [makePad(0, { buttons: { 0: true, 12: true } })]
  const buttonEvents = []
  let menuToggles = 0

  const poller = createGamepadPoller({
    getPads: () => pads,
    getGamepadMap: () => DEFAULT_GAMEPAD,
    getMode: () => 'native',
    onButton: (action, btn) => buttonEvents.push([action, btn]),
    onMenuToggle: () => { menuToggles += 1 },
  })

  poller.step()
  // Zero retropad button events forwarded or dispatched in native mode!
  assert.deepEqual(buttonEvents, [])
  assert.equal(menuToggles, 0)
  assert.equal(poller.connectedPads.value.length, 1)
  assert.equal(poller.connectedPads.value[0].label, 'Xbox Wireless Controller')

  // Press Guide/Home button (16) -> triggers once and latches while held
  pads = [makePad(0, { buttons: { 16: true } })]
  poller.step()
  poller.step()
  assert.equal(menuToggles, 1)

  // Release Guide -> re-arms
  pads = [makePad(0)]
  poller.step()

  // Simultaneous L3 (10) + R3 (11) on Pad #2 (index 1) -> triggers menu toggle!
  pads = [makePad(0), makePad(1, { buttons: { 10: true, 11: true } })]
  poller.step()
  poller.step()
  assert.equal(menuToggles, 2)
})

test('guest mode merges D-Pad and left-stick hysteresis without premature release and cleans up on pause', () => {
  let pads = [makePad(1)]
  let mode = 'guest'
  const events = []

  const poller = createGamepadPoller({
    getPads: () => pads,
    getGamepadMap: () => DEFAULT_GAMEPAD,
    getMode: () => mode,
    onButton: (action, btn) => {
      events.push(`${action}:${btn}`)
      return true
    },
  })

  // Push left analog stick right past 0.45 engage threshold (on non-zero pad index 1!)
  pads = [makePad(1, { axes: [0.62, 0] })]
  poller.step()
  assert.deepEqual(events, ['down:right'])

  // Slight relaxation to 0.35 stays latched (above 0.30 release threshold!)
  pads = [makePad(1, { axes: [0.35, 0] })]
  poller.step()
  assert.deepEqual(events, ['down:right'])

  // Also hold D-Pad Right (15), then release stick to 0 -> must NOT emit up:right while D-Pad still held!
  pads = [makePad(1, { buttons: { 15: true }, axes: [0, 0] })]
  poller.step()
  assert.deepEqual(events, ['down:right'])

  // Release D-Pad Right -> now emits up:right
  pads = [makePad(1, { buttons: {}, axes: [0, 0] })]
  poller.step()
  assert.deepEqual(events, ['down:right', 'up:right'])

  // Hold A (button 1 -> retropad 'a') + stick up (-0.8), then switch mode to 'paused' -> releases held inputs!
  events.length = 0
  pads = [makePad(1, { buttons: { 1: true }, axes: [0, -0.8] })]
  poller.step()
  assert.deepEqual(events.sort(), ['down:a', 'down:up'])

  events.length = 0
  mode = 'paused'
  poller.step()
  assert.deepEqual(events.sort(), ['up:a', 'up:up'])
})
