// User-customizable keyboard + gamepad mapping per virtual retropad button
// across 1P..4P local players, with exclusive physical gamepad slot assignment.
// Stored in localStorage, keyed by user id (guests share a single 'guest' slot).

import { ref, computed, watch } from 'vue'
import { useAuth } from './useAuth.js'

export const PLAYER_IDS = Object.freeze([1, 2, 3, 4])
export const UNASSIGNED_JOYPAD_INDEX = 99
const VALID_PAD_INDICES = new Set([0, 1, 2, 3])

export const BUTTON_DEFS = [
  { key: 'up',     label: '上',      group: 'dpad' },
  { key: 'down',   label: '下',      group: 'dpad' },
  { key: 'left',   label: '左',      group: 'dpad' },
  { key: 'right',  label: '右',      group: 'dpad' },
  { key: 'a',      label: 'A',       group: 'face' },
  { key: 'b',      label: 'B',       group: 'face' },
  { key: 'x',      label: 'X',       group: 'face' },
  { key: 'y',      label: 'Y',       group: 'face' },
  { key: 'l',      label: 'L',       group: 'shoulder' },
  { key: 'r',      label: 'R',       group: 'shoulder' },
  { key: 'l2',     label: 'L2',      group: 'shoulder' },
  { key: 'r2',     label: 'R2',      group: 'shoulder' },
  { key: 'start',  label: 'Start',   group: 'system' },
  { key: 'select', label: 'Select',  group: 'system' },
]

export const DEFAULT_KEYBOARD = Object.freeze({
  up: 'w', down: 's', left: 'a', right: 'd',
  a: 'k', b: 'j',
  x: 'i', y: 'u',
  l: 'q', r: 'e',
  l2: 'z', r2: 'c',
  start: 'enter', select: 'num1',
})

export const DEFAULT_PLAYER2_KEYBOARD = Object.freeze({
  up: 'up', down: 'down', left: 'left', right: 'right',
  a: 'keypad1', b: 'keypad2',
  x: 'keypad5', y: 'keypad4',
  l: 'keypad7', r: 'keypad9',
  l2: 'keypad0', r2: 'keypad3',
  start: 'multiply', select: 'divide',
})

export const EMPTY_KEYBOARD = Object.freeze(
  Object.fromEntries(BUTTON_DEFS.map(({ key }) => [key, ''])),
)

// numeric values are W3C Gamepad button indexes (Xbox layout).
export const DEFAULT_GAMEPAD = Object.freeze({
  a: 1, b: 0, x: 3, y: 2,
  l: 4, r: 5, l2: 6, r2: 7,
  select: 8, start: 9,
  up: 12, down: 13, left: 14, right: 15,
})

function defaultKeyboardForPlayer(player) {
  if (player === 1) return { ...DEFAULT_KEYBOARD }
  if (player === 2) return { ...DEFAULT_PLAYER2_KEYBOARD }
  return { ...EMPTY_KEYBOARD }
}

function defaultPadIndexForPlayer(player) {
  return VALID_PAD_INDICES.has(player - 1) ? player - 1 : null
}

// RetroArch names the top-row number keys num0..num9. Browser KeyboardEvent
// uses key="1" / code="Digit1", so keep the conversion in one place for
// physical keys, saved mappings, room guests, gamepads and the virtual pad.
export function normalizeKeyboardKey(rawKey, code = '', location = 0) {
  const key = String(rawKey ?? '')
  const eventCode = String(code ?? '')
  if (!key && !eventCode) return ''

  const digitCode = eventCode.match(/^Digit([0-9])$/)
  if (digitCode) return `num${digitCode[1]}`

  const keypadCode = eventCode.match(/^Numpad([0-9])$/)
  if (keypadCode) return `keypad${keypadCode[1]}`

  const numpadOperators = {
    NumpadMultiply: 'multiply',
    NumpadDivide: 'divide',
    NumpadAdd: 'add',
    NumpadSubtract: 'subtract',
  }
  if (numpadOperators[eventCode]) return numpadOperators[eventCode]

  if (key === ' ') return 'space'
  if (key === 'ArrowUp') return 'up'
  if (key === 'ArrowDown') return 'down'
  if (key === 'ArrowLeft') return 'left'
  if (key === 'ArrowRight') return 'right'
  if (key === 'Enter') return 'enter'
  if (key === 'Shift') return location === 2 ? 'rshift' : 'shift'

  const normalized = key.toLowerCase()
  if (/^[0-9]$/.test(normalized)) return `num${normalized}`
  return normalized
}

export function normalizeKeyboardMapping(keyboard = {}) {
  return Object.fromEntries(
    Object.entries(keyboard).map(([button, key]) => [
      button,
      key === '' || key == null ? '' : normalizeKeyboardKey(key),
    ]),
  )
}

const SPECIAL_KEY_LABELS = Object.freeze({
  up: '↑',
  down: '↓',
  left: '←',
  right: '→',
  multiply: '小键盘 *',
  divide: '小键盘 /',
  add: '小键盘 +',
  subtract: '小键盘 -',
})

export function keyboardKeyLabel(key) {
  if (!key) return ''
  const normalized = normalizeKeyboardKey(key)
  if (!normalized) return ''
  const digit = normalized.match(/^num([0-9])$/)
  if (digit) return digit[1]
  const keypad = normalized.match(/^keypad([0-9])$/)
  if (keypad) return `小键盘 ${keypad[1]}`
  if (SPECIAL_KEY_LABELS[normalized]) return SPECIAL_KEY_LABELS[normalized]
  return normalized
}

export function keyboardEventInit(key) {
  const normalized = normalizeKeyboardKey(key)
  const digit = normalized.match(/^num([0-9])$/)
  if (digit) {
    return {
      key: digit[1],
      code: `Digit${digit[1]}`,
      bubbles: true,
      cancelable: true,
      composed: true,
    }
  }

  const keypad = normalized.match(/^keypad([0-9])$/)
  if (keypad) {
    return {
      key: keypad[1],
      code: `Numpad${keypad[1]}`,
      location: 3,
      bubbles: true,
      cancelable: true,
      composed: true,
    }
  }

  const numpadOperators = {
    multiply: { key: '*', code: 'NumpadMultiply' },
    divide: { key: '/', code: 'NumpadDivide' },
    add: { key: '+', code: 'NumpadAdd' },
    subtract: { key: '-', code: 'NumpadSubtract' },
  }
  if (numpadOperators[normalized]) {
    return {
      ...numpadOperators[normalized],
      location: 3,
      bubbles: true,
      cancelable: true,
      composed: true,
    }
  }

  const domKey = {
    up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight',
    enter: 'Enter', space: ' ', shift: 'Shift', rshift: 'Shift',
    escape: 'Escape',
  }
  const domCode = {
    up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight',
    enter: 'Enter', space: 'Space', shift: 'ShiftLeft', rshift: 'ShiftRight',
    escape: 'Escape',
  }
  const functionKey = normalized.match(/^f([1-9]|1[0-5])$/)
  const eventKey = functionKey ? normalized.toUpperCase() : (domKey[normalized] || normalized)
  const eventCode = functionKey
    ? normalized.toUpperCase()
    : (domCode[normalized] || (/^[a-z]$/.test(normalized) ? `Key${normalized.toUpperCase()}` : normalized))
  const init = {
    key: eventKey,
    code: eventCode,
    bubbles: true,
    cancelable: true,
    composed: true,
  }
  if (normalized === 'rshift') init.location = 2
  return init
}

const P2_BUTTONS = [
  'up', 'down', 'left', 'right',
  'a', 'b', 'x', 'y',
  'l', 'r', 'start', 'select',
]

// All entries are understood by both RetroArch's config parser and its web
// input driver. There are 27 candidates, so even 14 fully customized P1
// buttons cannot exhaust the pool needed for P2's 12 buttons.
export const P2_KEY_POOL = [
  'keypad8', 'keypad2', 'keypad4', 'keypad6',
  'keypad1', 'keypad3', 'keypad7', 'keypad9',
  'keypad0', 'keypad5', 'multiply', 'divide',
  'add', 'subtract',
  'num0', 'num1', 'num2', 'num3', 'num4',
  'num5', 'num6', 'num7', 'num8', 'num9',
  'f13', 'f14', 'f15',
]

export function buildPlayer2KeyMap(player1Keyboard = {}) {
  const reserved = new Set(
    BUTTON_DEFS
      .map(({ key }) => normalizeKeyboardKey(player1Keyboard[key]))
      .filter(Boolean),
  )
  const available = P2_KEY_POOL.filter((key) => !reserved.has(key))
  if (available.length < P2_BUTTONS.length) {
    throw new Error('No collision-free keyboard mapping is available for player 2')
  }
  return Object.fromEntries(P2_BUTTONS.map((button, index) => [button, available[index]]))
}

export const P2_KEY_MAP = buildPlayer2KeyMap(DEFAULT_KEYBOARD)

// RetroArch config fragment for Netplay P2 using an already collision-free key map.
export function buildPlayer2RetroarchConfig(keyMap = P2_KEY_MAP) {
  const cfg = {}
  for (const [btn, key] of Object.entries(keyMap)) {
    cfg[`input_player2_${btn}`] = key
  }
  return cfg
}

export function normalizeStoredMapping(stored = null) {
  const rawPlayers = stored?.players && typeof stored.players === 'object' ? stored.players : {}
  const usedPadIndices = new Set()
  const players = {}

  for (const player of PLAYER_IDS) {
    const rawPlayer = rawPlayers[player] || rawPlayers[String(player)] || {}
    const legacyKb = player === 1 && !rawPlayers[1] && !rawPlayers['1'] ? stored?.keyboard : null
    const legacyGp = player === 1 && !rawPlayers[1] && !rawPlayers['1'] ? stored?.gamepad : null

    const keyboard = normalizeKeyboardMapping({
      ...defaultKeyboardForPlayer(player),
      ...(legacyKb || {}),
      ...(rawPlayer.keyboard || {}),
    })
    const gamepad = {
      ...DEFAULT_GAMEPAD,
      ...(legacyGp || {}),
      ...(rawPlayer.gamepad || {}),
    }

    let padIndex
    if ('padIndex' in rawPlayer) {
      padIndex = VALID_PAD_INDICES.has(rawPlayer.padIndex) ? rawPlayer.padIndex : null
    } else {
      padIndex = defaultPadIndexForPlayer(player)
    }
    if (padIndex !== null) {
      if (usedPadIndices.has(padIndex)) padIndex = null
      else usedPadIndices.add(padIndex)
    }

    players[player] = { keyboard, gamepad, padIndex }
  }

  return {
    keyboard: { ...players[1].keyboard },
    gamepad: { ...players[1].gamepad },
    players,
  }
}

export function buildMultiPlayerRetroarchConfig(players = {}) {
  const cfg = {
    input_max_users: 4,
  }
  for (const player of PLAYER_IDS) {
    const pCfg = players[player] || {
      keyboard: defaultKeyboardForPlayer(player),
      gamepad: DEFAULT_GAMEPAD,
      padIndex: defaultPadIndexForPlayer(player),
    }
    cfg[`input_player${player}_joypad_index`] = VALID_PAD_INDICES.has(pCfg.padIndex)
      ? pCfg.padIndex
      : UNASSIGNED_JOYPAD_INDEX

    for (const { key } of BUTTON_DEFS) {
      const kbKey = pCfg.keyboard?.[key]
      cfg[`input_player${player}_${key}`] = kbKey || 'nul'
      const gpBtn = pCfg.gamepad?.[key]
      if (typeof gpBtn === 'number') {
        cfg[`input_player${player}_${key}_btn`] = gpBtn
      }
    }
  }
  return cfg
}

function storageKey(userId) { return `input-mapping:${userId || 'guest'}` }

function loadMapping(userId) {
  try {
    const raw = localStorage.getItem(storageKey(userId))
    if (!raw) return null
    return JSON.parse(raw)
  } catch { return null }
}

function saveMapping(userId, nextMapping) {
  try {
    localStorage?.setItem?.(storageKey(userId), JSON.stringify(nextMapping))
  } catch {}
}

function syncTopLevelAliases(players) {
  return {
    keyboard: { ...players[1].keyboard },
    gamepad: { ...players[1].gamepad },
    players,
  }
}

const mapping = ref(normalizeStoredMapping(null))
let loaded = false
export const USER_MAPPING_WATCH_OPTIONS = Object.freeze({ flush: 'sync' })

function refreshForUser(userId) {
  mapping.value = normalizeStoredMapping(loadMapping(userId))
}

function validPlayer(player) {
  return PLAYER_IDS.includes(player) ? player : 1
}

export function useInputMapping() {
  const { user } = useAuth()

  if (!loaded) {
    loaded = true
    refreshForUser(user.value?.id)
    watch(() => user.value?.id, (id) => refreshForUser(id), USER_MAPPING_WATCH_OPTIONS)
  }

  function commitPlayers(nextPlayers) {
    mapping.value = syncTopLevelAliases(nextPlayers)
    saveMapping(user.value?.id, mapping.value)
  }

  function setKeyboard(btn, key, player = 1) {
    const p = validPlayer(player)
    const current = mapping.value.players[p]
    const normalizedKey = key === '' || key == null ? '' : normalizeKeyboardKey(key)
    commitPlayers({
      ...mapping.value.players,
      [p]: {
        ...current,
        keyboard: { ...current.keyboard, [btn]: normalizedKey },
      },
    })
  }

  function clearKeyboardKey(btn, player = 1) {
    setKeyboard(btn, '', player)
  }

  function setGamepad(btn, idx, player = 1) {
    const p = validPlayer(player)
    const current = mapping.value.players[p]
    commitPlayers({
      ...mapping.value.players,
      [p]: {
        ...current,
        gamepad: { ...current.gamepad, [btn]: idx },
      },
    })
  }

  function setPlayerPadIndex(player, padIndex) {
    const p = validPlayer(player)
    const normalizedPad = VALID_PAD_INDICES.has(padIndex) ? padIndex : null
    const nextPlayers = {}
    for (const id of PLAYER_IDS) {
      const existing = mapping.value.players[id]
      if (id === p) {
        nextPlayers[id] = { ...existing, padIndex: normalizedPad }
      } else if (normalizedPad !== null && existing.padIndex === normalizedPad) {
        nextPlayers[id] = { ...existing, padIndex: null }
      } else {
        nextPlayers[id] = { ...existing }
      }
    }
    commitPlayers(nextPlayers)
  }

  function applySplitKeyboardGamepadPreset() {
    const nextPlayers = {}
    for (const id of PLAYER_IDS) {
      const existing = mapping.value.players[id]
      if (id === 1) {
        nextPlayers[1] = { ...existing, padIndex: null }
      } else if (id === 2) {
        nextPlayers[2] = { ...existing, padIndex: 0 }
      } else {
        nextPlayers[id] = {
          ...existing,
          padIndex: existing.padIndex === 0 ? null : existing.padIndex,
        }
      }
    }
    commitPlayers(nextPlayers)
  }

  function resetKeyboard(player = 1) {
    const p = validPlayer(player)
    const current = mapping.value.players[p]
    commitPlayers({
      ...mapping.value.players,
      [p]: {
        ...current,
        keyboard: defaultKeyboardForPlayer(p),
      },
    })
  }

  function resetGamepad(player = 1) {
    const p = validPlayer(player)
    const current = mapping.value.players[p]
    commitPlayers({
      ...mapping.value.players,
      [p]: {
        ...current,
        gamepad: { ...DEFAULT_GAMEPAD },
      },
    })
  }

  const retroarchConfig = computed(() =>
    buildMultiPlayerRetroarchConfig(mapping.value.players),
  )

  return {
    mapping: computed(() => mapping.value),
    retroarchConfig,
    setKeyboard,
    clearKeyboardKey,
    setGamepad,
    setPlayerPadIndex,
    applySplitKeyboardGamepadPreset,
    resetKeyboard,
    resetGamepad,
  }
}
