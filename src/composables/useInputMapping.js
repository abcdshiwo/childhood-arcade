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

const CODE_TO_RETROARCH_KEY = Object.freeze({
  NumpadMultiply: 'multiply',
  NumpadDivide: 'divide',
  NumpadAdd: 'add',
  NumpadSubtract: 'subtract',
  NumpadEnter: 'kp_enter',
  NumpadDecimal: 'kp_period',
  NumpadEqual: 'kp_equals',
  Delete: 'del',
  Insert: 'insert',
  Home: 'home',
  End: 'end',
  PageUp: 'pageup',
  PageDown: 'pagedown',
  Backspace: 'backspace',
  Tab: 'tab',
  CapsLock: 'capslock',
  NumLock: 'numlock',
  ScrollLock: 'scroll_lock',
  PrintScreen: 'print_screen',
  Pause: 'pause',
  ShiftLeft: 'shift',
  ShiftRight: 'rshift',
  ControlLeft: 'ctrl',
  ControlRight: 'rctrl',
  AltLeft: 'alt',
  AltRight: 'ralt',
  Comma: 'comma',
  Period: 'period',
  Slash: 'slash',
  Semicolon: 'semicolon',
  Quote: 'quote',
  BracketLeft: 'leftbracket',
  BracketRight: 'rightbracket',
  Minus: 'minus',
  Equal: 'equals',
  Backquote: 'backquote',
  Backslash: 'backslash',
})

const RAW_KEY_TO_RETROARCH_KEY = Object.freeze({
  ' ': 'space',
  arrowup: 'up',
  arrowdown: 'down',
  arrowleft: 'left',
  arrowright: 'right',
  delete: 'del',
  ',': 'comma',
  '.': 'period',
  '/': 'slash',
  ';': 'semicolon',
  "'": 'quote',
  '[': 'leftbracket',
  ']': 'rightbracket',
  '-': 'minus',
  '=': 'equals',
  '`': 'backquote',
  '\\': 'backslash',
  scrolllock: 'scroll_lock',
  printscreen: 'print_screen',
})

// RetroArch names the top-row number keys num0..num9 and uses canonical tokens
// in rwebinput (e.g. 'del', 'kp_enter', 'kp_period', 'comma'). Keep conversion
// in one place for physical keys, saved mappings, room guests, and pulses.
export function normalizeKeyboardKey(rawKey, code = '', location = 0) {
  const key = String(rawKey ?? '')
  const eventCode = String(code ?? '')
  if (!key && !eventCode) return ''

  const digitCode = eventCode.match(/^Digit([0-9])$/)
  if (digitCode) return `num${digitCode[1]}`

  const keypadCode = eventCode.match(/^Numpad([0-9])$/)
  if (keypadCode) return `keypad${keypadCode[1]}`

  if (CODE_TO_RETROARCH_KEY[eventCode]) return CODE_TO_RETROARCH_KEY[eventCode]

  if (key === 'Enter') return location === 3 ? 'kp_enter' : 'enter'
  if (key === 'Shift') return location === 2 ? 'rshift' : 'shift'
  if (key === 'Control') return location === 2 ? 'rctrl' : 'ctrl'
  if (key === 'Alt') return location === 2 ? 'ralt' : 'alt'

  const lower = key.toLowerCase()
  if (RAW_KEY_TO_RETROARCH_KEY[lower]) return RAW_KEY_TO_RETROARCH_KEY[lower]
  if (RAW_KEY_TO_RETROARCH_KEY[key]) return RAW_KEY_TO_RETROARCH_KEY[key]
  if (/^[0-9]$/.test(lower)) return `num${lower}`
  return lower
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
  kp_enter: '小键盘 Enter',
  kp_period: '小键盘 .',
  kp_equals: '小键盘 =',
  del: 'Delete',
  insert: 'Insert',
  home: 'Home',
  end: 'End',
  pageup: 'PgUp',
  pagedown: 'PgDn',
  backspace: 'Backspace',
  tab: 'Tab',
  space: 'Space',
  enter: 'Enter',
  shift: 'Shift',
  rshift: '右 Shift',
  ctrl: 'Ctrl',
  rctrl: '右 Ctrl',
  alt: 'Alt',
  ralt: '右 Alt',
  comma: ',',
  period: '.',
  slash: '/',
  semicolon: ';',
  quote: "'",
  leftbracket: '[',
  rightbracket: ']',
  minus: '-',
  equals: '=',
  backquote: '`',
  backslash: '\\',
  scroll_lock: 'ScrollLock',
  print_screen: 'PrintScreen',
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

const RETROARCH_KEY_TO_EVENT = Object.freeze({
  multiply: { key: '*', code: 'NumpadMultiply', location: 3 },
  divide: { key: '/', code: 'NumpadDivide', location: 3 },
  add: { key: '+', code: 'NumpadAdd', location: 3 },
  subtract: { key: '-', code: 'NumpadSubtract', location: 3 },
  kp_enter: { key: 'Enter', code: 'NumpadEnter', location: 3 },
  kp_period: { key: '.', code: 'NumpadDecimal', location: 3 },
  kp_equals: { key: '=', code: 'NumpadEqual', location: 3 },
  up: { key: 'ArrowUp', code: 'ArrowUp' },
  down: { key: 'ArrowDown', code: 'ArrowDown' },
  left: { key: 'ArrowLeft', code: 'ArrowLeft' },
  right: { key: 'ArrowRight', code: 'ArrowRight' },
  enter: { key: 'Enter', code: 'Enter' },
  space: { key: ' ', code: 'Space' },
  escape: { key: 'Escape', code: 'Escape' },
  tab: { key: 'Tab', code: 'Tab' },
  backspace: { key: 'Backspace', code: 'Backspace' },
  del: { key: 'Delete', code: 'Delete' },
  insert: { key: 'Insert', code: 'Insert' },
  home: { key: 'Home', code: 'Home' },
  end: { key: 'End', code: 'End' },
  pageup: { key: 'PageUp', code: 'PageUp' },
  pagedown: { key: 'PageDown', code: 'PageDown' },
  capslock: { key: 'CapsLock', code: 'CapsLock' },
  numlock: { key: 'NumLock', code: 'NumLock' },
  scroll_lock: { key: 'ScrollLock', code: 'ScrollLock' },
  print_screen: { key: 'PrintScreen', code: 'PrintScreen' },
  pause: { key: 'Pause', code: 'Pause' },
  shift: { key: 'Shift', code: 'ShiftLeft', location: 1 },
  rshift: { key: 'Shift', code: 'ShiftRight', location: 2 },
  ctrl: { key: 'Control', code: 'ControlLeft', location: 1 },
  rctrl: { key: 'Control', code: 'ControlRight', location: 2 },
  alt: { key: 'Alt', code: 'AltLeft', location: 1 },
  ralt: { key: 'Alt', code: 'AltRight', location: 2 },
  comma: { key: ',', code: 'Comma' },
  period: { key: '.', code: 'Period' },
  slash: { key: '/', code: 'Slash' },
  semicolon: { key: ';', code: 'Semicolon' },
  quote: { key: "'", code: 'Quote' },
  leftbracket: { key: '[', code: 'BracketLeft' },
  rightbracket: { key: ']', code: 'BracketRight' },
  minus: { key: '-', code: 'Minus' },
  equals: { key: '=', code: 'Equal' },
  backquote: { key: '`', code: 'Backquote' },
  backslash: { key: '\\', code: 'Backslash' },
})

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

  if (RETROARCH_KEY_TO_EVENT[normalized]) {
    return {
      ...RETROARCH_KEY_TO_EVENT[normalized],
      bubbles: true,
      cancelable: true,
      composed: true,
    }
  }

  const functionKey = normalized.match(/^f([1-9]|1[0-5])$/)
  const eventKey = functionKey ? normalized.toUpperCase() : normalized
  const eventCode = functionKey
    ? normalized.toUpperCase()
    : (/^[a-z]$/.test(normalized) ? `Key${normalized.toUpperCase()}` : normalized)
  return {
    key: eventKey,
    code: eventCode,
    bubbles: true,
    cancelable: true,
    composed: true,
  }
}

const P2_BUTTONS = [
  'up', 'down', 'left', 'right',
  'a', 'b', 'x', 'y',
  'l', 'r', 'start', 'select',
  'l2', 'r2',
]

// All 34 entries are understood by both RetroArch's config parser and its web
// input driver (`rwebinput`). Even 14 fully customized P1 buttons leave >= 20
// keys available for P2's 14 buttons.
export const P2_KEY_POOL = [
  'keypad8', 'keypad2', 'keypad4', 'keypad6',
  'keypad1', 'keypad3', 'keypad7', 'keypad9',
  'keypad0', 'keypad5', 'multiply', 'divide',
  'add', 'subtract', 'kp_enter', 'kp_period',
  'num0', 'num1', 'num2', 'num3', 'num4',
  'num5', 'num6', 'num7', 'num8', 'num9',
  'f13', 'f14', 'f15',
  'insert', 'home', 'end', 'pageup', 'pagedown',
]

export const ARCADE_FALLBACK_KEY_POOL = [
  'f13', 'f14', 'f15',
  'scroll_lock', 'print_screen', 'kp_equals',
  'kp_enter', 'kp_period',
  'insert', 'home', 'end', 'pageup', 'pagedown',
  'add', 'subtract', 'multiply', 'divide',
  'keypad0', 'keypad1', 'keypad2', 'keypad3', 'keypad4',
  'keypad5', 'keypad6', 'keypad7', 'keypad8', 'keypad9',
]

const RESERVED_HOTKEY_TOKENS = new Set([
  'f2', 'f5', 'f8', 'f9', 'f10', 'pause', 'tab', 'escape',
])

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

// Complete 14-button RetroArch config fragment for Netplay P2 so no local 2P
// key (such as l2/r2) can leak from base config and collide with Guest inputs.
export function buildPlayer2RetroarchConfig(keyMap = P2_KEY_MAP) {
  const cfg = {}
  for (const { key } of BUTTON_DEFS) {
    cfg[`input_player2_${key}`] = keyMap?.[key] || 'nul'
  }
  return cfg
}

// Allocates collision-free synthetic fallback keys for unbound 2P..4P `select`
// and `start` slots at boot time so ControlPopover's "2P-4P 投币 / 开始" quick
// buttons work via rwebinput without cluttering stored user profiles.
export function resolveEffectiveLocalPlayerKeyMaps(players = {}) {
  const used = new Set(RESERVED_HOTKEY_TOKENS)
  const effective = {}

  for (const player of PLAYER_IDS) {
    const pCfg = players?.[player]
    const rawKb = pCfg?.keyboard && typeof pCfg.keyboard === 'object'
      ? pCfg.keyboard
      : defaultKeyboardForPlayer(player)
    const normalized = normalizeKeyboardMapping(rawKb)
    effective[player] = { ...EMPTY_KEYBOARD, ...normalized }
    for (const key of Object.values(effective[player])) {
      if (key) used.add(key)
    }
  }

  for (const player of [2, 3, 4]) {
    for (const btn of ['select', 'start']) {
      if (!effective[player][btn]) {
        const fallback = ARCADE_FALLBACK_KEY_POOL.find((candidate) => !used.has(candidate))
        if (fallback) {
          used.add(fallback)
          effective[player][btn] = fallback
        }
      }
    }
  }

  return effective
}

function coercePlayerRecord(rawPlayers, player) {
  const candidate = rawPlayers?.[player] ?? rawPlayers?.[String(player)]
  return candidate && typeof candidate === 'object' && !Array.isArray(candidate)
    ? candidate
    : null
}

export function normalizeStoredMapping(stored = null) {
  const rawPlayers = stored?.players && typeof stored.players === 'object' ? stored.players : {}
  const usedPadIndices = new Set()
  const resolvedPads = {}

  // Pass 1: honor explicit `padIndex` claims first so implicit 1P default (0)
  // never steals an explicitly configured `{ players: { 2: { padIndex: 0 } } }`.
  for (const player of PLAYER_IDS) {
    const rawPlayer = coercePlayerRecord(rawPlayers, player)
    if (rawPlayer && 'padIndex' in rawPlayer) {
      let padIndex = VALID_PAD_INDICES.has(rawPlayer.padIndex) ? rawPlayer.padIndex : null
      if (padIndex !== null) {
        if (usedPadIndices.has(padIndex)) padIndex = null
        else usedPadIndices.add(padIndex)
      }
      resolvedPads[player] = padIndex
    }
  }

  // Pass 2: fill default pad indices for players without an explicit padIndex.
  for (const player of PLAYER_IDS) {
    if (!(player in resolvedPads)) {
      const defPad = defaultPadIndexForPlayer(player)
      if (defPad !== null && !usedPadIndices.has(defPad)) {
        usedPadIndices.add(defPad)
        resolvedPads[player] = defPad
      } else {
        resolvedPads[player] = null
      }
    }
  }

  const players = {}
  for (const player of PLAYER_IDS) {
    const rawPlayer = coercePlayerRecord(rawPlayers, player) || {}
    const hasExplicitP1 = Boolean(coercePlayerRecord(rawPlayers, 1))
    const legacyKb = player === 1 && !hasExplicitP1 && stored?.keyboard && typeof stored.keyboard === 'object'
      ? stored.keyboard
      : null
    const legacyGp = player === 1 && !hasExplicitP1 && stored?.gamepad && typeof stored.gamepad === 'object'
      ? stored.gamepad
      : null

    const keyboard = normalizeKeyboardMapping({
      ...defaultKeyboardForPlayer(player),
      ...(legacyKb || {}),
      ...(rawPlayer.keyboard && typeof rawPlayer.keyboard === 'object' ? rawPlayer.keyboard : {}),
    })
    const gamepad = {
      ...DEFAULT_GAMEPAD,
      ...(legacyGp || {}),
      ...(rawPlayer.gamepad && typeof rawPlayer.gamepad === 'object' ? rawPlayer.gamepad : {}),
    }

    players[player] = { keyboard, gamepad, padIndex: resolvedPads[player] }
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
  const effectiveKeyboards = resolveEffectiveLocalPlayerKeyMaps(players)

  for (const player of PLAYER_IDS) {
    const pCfg = players?.[player] || {
      gamepad: DEFAULT_GAMEPAD,
      padIndex: defaultPadIndexForPlayer(player),
    }
    cfg[`input_player${player}_joypad_index`] = VALID_PAD_INDICES.has(pCfg.padIndex)
      ? pCfg.padIndex
      : UNASSIGNED_JOYPAD_INDEX

    const kb = effectiveKeyboards[player] || {}
    for (const { key } of BUTTON_DEFS) {
      const kbKey = kb[key]
      cfg[`input_player${player}_${key}`] = kbKey || 'nul'
      const gpBtn = pCfg.gamepad?.[key]
      if (Number.isInteger(gpBtn) && gpBtn >= 0) {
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
