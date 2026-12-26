import assert from 'node:assert/strict'
import test from 'node:test'

import {
  BUTTON_DEFS,
  DEFAULT_PLAYER2_KEYBOARD,
  PLAYER_IDS,
  UNASSIGNED_JOYPAD_INDEX,
  buildMultiPlayerRetroarchConfig,
  normalizeStoredMapping,
  useInputMapping,
} from '../src/composables/useInputMapping.js'

test('1P and 2P default keyboard profiles cover all 14 buttons with zero physical key overlap', () => {
  assert.deepEqual(PLAYER_IDS, [1, 2, 3, 4])
  const normalized = normalizeStoredMapping(null)
  const p1Keys = Object.values(normalized.players[1].keyboard).filter(Boolean)
  const p2Keys = Object.values(normalized.players[2].keyboard).filter(Boolean)

  assert.equal(p1Keys.length, BUTTON_DEFS.length)
  assert.equal(p2Keys.length, BUTTON_DEFS.length)
  assert.equal(new Set(p1Keys).size, BUTTON_DEFS.length)
  assert.equal(new Set(p2Keys).size, BUTTON_DEFS.length)
  for (const key of p2Keys) {
    assert.equal(p1Keys.includes(key), false, `2P default key "${key}" overlaps 1P`)
  }
  assert.deepEqual(normalized.players[2].keyboard, DEFAULT_PLAYER2_KEYBOARD)
  assert.equal(normalized.players[1].padIndex, 0)
  assert.equal(normalized.players[2].padIndex, 1)
  assert.equal(normalized.players[3].padIndex, 2)
  assert.equal(normalized.players[4].padIndex, 3)
})

test('normalizeStoredMapping migrates legacy single-player JSON and deduplicates conflicting padIndex assignments', () => {
  const migrated = normalizeStoredMapping({
    keyboard: { a: 'l', select: '2' },
    gamepad: { a: 3 },
  })
  assert.equal(migrated.keyboard.a, 'l')
  assert.equal(migrated.keyboard.select, 'num2')
  assert.equal(migrated.players[1].keyboard.a, 'l')
  assert.equal(migrated.players[1].gamepad.a, 3)
  assert.equal(migrated.players[2].keyboard.up, 'up')

  const deduped = normalizeStoredMapping({
    players: {
      1: { padIndex: 0 },
      2: { padIndex: 0 }, // duplicate physical pad 0 -> cleared to null
    },
  })
  assert.equal(deduped.players[1].padIndex, 0)
  assert.equal(deduped.players[2].padIndex, null)
})

test('exclusive pad assignment and 1P-keyboard + 2P-gamepad preset emit exact RetroArch joypad_index values', () => {
  const {
    mapping,
    retroarchConfig,
    setKeyboard,
    setPlayerPadIndex,
    applySplitKeyboardGamepadPreset,
    resetKeyboard,
  } = useInputMapping()

  // Apply 1P keyboard-only + 2P physical controller #1 (index 0)
  applySplitKeyboardGamepadPreset()
  assert.equal(mapping.value.players[1].padIndex, null)
  assert.equal(mapping.value.players[2].padIndex, 0)

  const cfg = retroarchConfig.value
  assert.equal(cfg.input_max_users, 4)
  assert.equal(cfg.input_player1_joypad_index, UNASSIGNED_JOYPAD_INDEX)
  assert.equal(cfg.input_player2_joypad_index, 0)
  assert.equal(cfg.input_player2_select, 'divide')
  assert.equal(cfg.input_player2_start, 'multiply')

  // Assigning pad 0 to 3P must automatically unassign pad 0 from 2P
  setPlayerPadIndex(3, 0)
  assert.equal(mapping.value.players[2].padIndex, null)
  assert.equal(mapping.value.players[3].padIndex, 0)

  // Per-player keyboard edit & reset
  setKeyboard('a', 'm', 3)
  assert.equal(mapping.value.players[3].keyboard.a, 'm')
  assert.equal(buildMultiPlayerRetroarchConfig(mapping.value.players).input_player3_a, 'm')
  resetKeyboard(3)
  assert.equal(mapping.value.players[3].keyboard.a, '')
  assert.equal(buildMultiPlayerRetroarchConfig(mapping.value.players).input_player3_a, 'nul')

  // Restore defaults for subsequent tests
  setPlayerPadIndex(1, 0)
  setPlayerPadIndex(2, 1)
  setPlayerPadIndex(3, 2)
  setPlayerPadIndex(4, 3)
  resetKeyboard(1)
  resetKeyboard(2)
})
