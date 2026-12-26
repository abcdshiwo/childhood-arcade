import assert from 'node:assert/strict'
import test from 'node:test'

import {
  BUTTON_DEFS,
  DEFAULT_KEYBOARD,
  DEFAULT_PLAYER2_KEYBOARD,
  P2_KEY_POOL,
  PLAYER_IDS,
  UNASSIGNED_JOYPAD_INDEX,
  buildMultiPlayerRetroarchConfig,
  buildPlayer2KeyMap,
  buildPlayer2RetroarchConfig,
  keyboardEventInit,
  normalizeKeyboardKey,
  normalizeStoredMapping,
  resolveEffectiveLocalPlayerKeyMaps,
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

test('normalizeStoredMapping migrates legacy single-player JSON, guards malformed entries, and honors explicit padIndex over defaults', () => {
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

  // Explicit 2P padIndex: 0 must not be clobbered by implicit 1P default padIndex: 0,
  // and primitive players entries must not throw TypeError (M3).
  const explicitP2 = normalizeStoredMapping({
    players: {
      1: 'corrupt-primitive',
      2: { padIndex: 0 },
    },
  })
  assert.equal(explicitP2.players[2].padIndex, 0)
  assert.equal(explicitP2.players[1].padIndex, null)
})

test('Netplay P2 config covers all 14 buttons including l2 and r2 without leaking local 2P keys (C2)', () => {
  const base = buildMultiPlayerRetroarchConfig(normalizeStoredMapping(null).players)
  const p2Map = buildPlayer2KeyMap(DEFAULT_KEYBOARD)
  assert.equal(Object.keys(p2Map).length, BUTTON_DEFS.length)
  assert.ok(p2Map.l2)
  assert.ok(p2Map.r2)

  const merged = {
    ...base,
    ...buildPlayer2RetroarchConfig(p2Map),
    input_player2_joypad_index: UNASSIGNED_JOYPAD_INDEX,
  }
  const p2Assigned = BUTTON_DEFS.map(({ key }) => merged[`input_player2_${key}`])
  assert.equal(new Set(p2Assigned).size, BUTTON_DEFS.length, 'Netplay P2 keys must not collide internally')
  const p1Assigned = new Set(Object.values(DEFAULT_KEYBOARD))
  for (const k of p2Assigned) {
    assert.equal(p1Assigned.has(k), false, `Netplay P2 key ${k} overlaps P1`)
  }

  // Survives even when all 14 P1 buttons are customized to P2_KEY_POOL entries
  const customP1 = Object.fromEntries(BUTTON_DEFS.map((b, i) => [b.key, P2_KEY_POOL[i]]))
  const customP2 = buildPlayer2KeyMap(customP1)
  assert.equal(Object.keys(customP2).length, BUTTON_DEFS.length)
})

test('resolveEffectiveLocalPlayerKeyMaps allocates collision-free arcade coin/start fallback keys for 2P-4P without mutating empty profiles (C3)', () => {
  const normalized = normalizeStoredMapping(null)
  assert.equal(normalized.players[3].keyboard.select, '')
  assert.equal(normalized.players[3].keyboard.start, '')
  assert.equal(normalized.players[4].keyboard.select, '')
  assert.equal(normalized.players[4].keyboard.start, '')

  const effective = resolveEffectiveLocalPlayerKeyMaps(normalized.players)
  const cfg = buildMultiPlayerRetroarchConfig(normalized.players)

  for (const p of [2, 3, 4]) {
    for (const btn of ['select', 'start']) {
      const k = effective[p][btn]
      assert.ok(k && k !== 'nul', `expected fallback key for ${p}P ${btn}`)
      assert.equal(cfg[`input_player${p}_${btn}`], k)
    }
  }

  // Zero collision across all 1P..4P effective keys
  const allBound = []
  for (const p of PLAYER_IDS) {
    for (const { key } of BUTTON_DEFS) {
      const v = cfg[`input_player${p}_${key}`]
      if (v && v !== 'nul') allBound.push(v)
    }
  }
  assert.equal(new Set(allBound).size, allBound.length)
})

test('normalizeKeyboardKey and keyboardEventInit round-trip RetroArch rwebinput special and punctuation keys (I4)', () => {
  assert.equal(normalizeKeyboardKey('Delete', 'Delete', 0), 'del')
  assert.deepEqual(
    { key: keyboardEventInit('del').key, code: keyboardEventInit('del').code },
    { key: 'Delete', code: 'Delete' },
  )

  assert.equal(normalizeKeyboardKey('Enter', 'NumpadEnter', 3), 'kp_enter')
  assert.equal(keyboardEventInit('kp_enter').code, 'NumpadEnter')
  assert.equal(keyboardEventInit('kp_enter').location, 3)

  assert.equal(normalizeKeyboardKey('.', 'NumpadDecimal', 3), 'kp_period')
  assert.equal(keyboardEventInit('kp_period').code, 'NumpadDecimal')

  assert.equal(normalizeKeyboardKey('Control', 'ControlRight', 2), 'rctrl')
  assert.equal(normalizeKeyboardKey('Control', 'ControlLeft', 1), 'ctrl')
  assert.equal(normalizeKeyboardKey('Alt', 'AltRight', 2), 'ralt')
  assert.equal(normalizeKeyboardKey(',', 'Comma', 0), 'comma')
  assert.equal(normalizeKeyboardKey('[', 'BracketLeft', 0), 'leftbracket')
  assert.equal(normalizeKeyboardKey('/', 'Slash', 0), 'slash')
})

test('exclusive pad assignment and 1P-keyboard + 2P-gamepad preset emit exact RetroArch joypad_index values', () => {
  const {
    mapping,
    retroarchConfig,
    setKeyboard,
    setPlayerPadIndex,
    applySplitKeyboardGamepadPreset,
    resetKeyboard,
    resetGamepad,
  } = useInputMapping()

  try {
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
  } finally {
    // Restore defaults for subsequent tests (M5)
    for (const p of PLAYER_IDS) {
      setPlayerPadIndex(p, p - 1)
      resetKeyboard(p)
      resetGamepad(p)
    }
  }
})
