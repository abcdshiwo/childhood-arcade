import assert from 'node:assert/strict'
import test from 'node:test'

import { resolvePlayerHotkey } from '../src/utils/playerHotkeys.js'

test('resolvePlayerHotkey maps desktop function keys and Tab fast-forward hold without colliding with P1 keys', () => {
  const baseCtx = {
    inputModalOpen: false,
    isRoomMode: false,
    isGuestMode: false,
    canSave: true,
    player1Keyboard: {
      up: 'w',
      down: 's',
      left: 'a',
      right: 'd',
      a: 'k',
      b: 'j',
      start: 'enter',
      select: 'num1',
    },
  }

  assert.deepEqual(
    resolvePlayerHotkey({ type: 'keydown', key: 'F5', code: 'F5' }, baseCtx),
    { action: 'quick-save', preventDefault: true },
  )
  assert.deepEqual(
    resolvePlayerHotkey({ type: 'keydown', key: 'F8', code: 'F8' }, baseCtx),
    { action: 'quick-load', preventDefault: true },
  )
  assert.deepEqual(
    resolvePlayerHotkey({ type: 'keydown', key: 'F2', code: 'F2' }, baseCtx),
    { action: 'toggle-save-drawer', preventDefault: true },
  )
  assert.deepEqual(
    resolvePlayerHotkey({ type: 'keydown', key: 'F9', code: 'F9' }, baseCtx),
    { action: 'toggle-mute', preventDefault: true },
  )
  assert.deepEqual(
    resolvePlayerHotkey({ type: 'keydown', key: 'F10', code: 'F10' }, baseCtx),
    { action: 'toggle-pause', preventDefault: true },
  )
  assert.deepEqual(
    resolvePlayerHotkey({ type: 'keydown', key: 'Pause', code: 'Pause' }, baseCtx),
    { action: 'toggle-pause', preventDefault: true },
  )
  assert.deepEqual(
    resolvePlayerHotkey({ type: 'keydown', key: 'Tab', code: 'Tab' }, baseCtx),
    { action: 'fast-forward-on', preventDefault: true },
  )
  assert.deepEqual(
    resolvePlayerHotkey({ type: 'keyup', key: 'Tab', code: 'Tab' }, baseCtx),
    { action: 'fast-forward-off', preventDefault: true },
  )
  // Releasing Tab while Alt/Ctrl is held (e.g. Alt+Tab) must still turn fast-forward off
  assert.deepEqual(
    resolvePlayerHotkey({ type: 'keyup', key: 'Tab', code: 'Tab', altKey: true }, baseCtx),
    { action: 'fast-forward-off', preventDefault: true },
  )
})

test('resolvePlayerHotkey ignores editable targets, modifiers, InputSettings modal, room Tab, and P1 custom collisions', () => {
  const baseCtx = {
    inputModalOpen: false,
    isRoomMode: false,
    isGuestMode: false,
    canSave: true,
    player1Keyboard: { a: 'f5', select: 'tab' },
  }

  // Editable target -> null
  assert.equal(
    resolvePlayerHotkey(
      { type: 'keydown', key: 'F9', code: 'F9', target: { tagName: 'INPUT' } },
      baseCtx,
    ),
    null,
  )

  // Modifier keys -> null
  assert.equal(
    resolvePlayerHotkey({ type: 'keydown', key: 'F5', code: 'F5', ctrlKey: true }, baseCtx),
    null,
  )

  // InputSettings modal open -> null
  assert.equal(
    resolvePlayerHotkey(
      { type: 'keydown', key: 'F9', code: 'F9' },
      { ...baseCtx, inputModalOpen: true },
    ),
    null,
  )

  // Bound in player1Keyboard -> skipped to avoid hijacking custom player mapping
  assert.equal(
    resolvePlayerHotkey({ type: 'keydown', key: 'F5', code: 'F5' }, baseCtx),
    null,
  )
  assert.equal(
    resolvePlayerHotkey({ type: 'keydown', key: 'Tab', code: 'Tab' }, baseCtx),
    null,
  )

  // Netplay room mode disables Tab fast-forward and guest disables pause/save
  assert.equal(
    resolvePlayerHotkey(
      { type: 'keydown', key: 'Tab', code: 'Tab' },
      { ...baseCtx, player1Keyboard: {}, isRoomMode: true },
    ),
    null,
  )
  assert.equal(
    resolvePlayerHotkey(
      { type: 'keydown', key: 'F10', code: 'F10' },
      { ...baseCtx, player1Keyboard: {}, isRoomMode: true, isGuestMode: true, canSave: false },
    ),
    null,
  )
  // Guest CAN still toggle local mute via F9!
  assert.deepEqual(
    resolvePlayerHotkey(
      { type: 'keydown', key: 'F9', code: 'F9' },
      { ...baseCtx, player1Keyboard: {}, isRoomMode: true, isGuestMode: true, canSave: false },
    ),
    { action: 'toggle-mute', preventDefault: true },
  )
})
