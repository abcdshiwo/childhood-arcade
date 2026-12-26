import { isEditableEventTarget } from './editableTarget.js'
import { normalizeKeyboardKey } from '../composables/useInputMapping.js'

export function resolvePlayerHotkey(
  event,
  {
    inputModalOpen = false,
    isRoomMode = false,
    isGuestMode = false,
    canSave = true,
    player1Keyboard = {},
    extraKeyboards = [],
  } = {},
) {
  if (!event || isEditableEventTarget(event.target)) return null
  if (inputModalOpen) return null

  const normalized = normalizeKeyboardKey(event.key, event.code, event.location)
  const reserved = new Set()
  for (const kb of [player1Keyboard, ...(Array.isArray(extraKeyboards) ? extraKeyboards : [])]) {
    if (!kb || typeof kb !== 'object') continue
    for (const raw of Object.values(kb)) {
      const k = normalizeKeyboardKey(raw)
      if (k) reserved.add(k)
    }
  }
  if (reserved.has(normalized)) return null

  const key = event.key || ''
  const code = event.code || ''
  const isTab = key === 'Tab' || code === 'Tab'

  // Check Tab keyup BEFORE modifier guard so Alt+Tab release always clears fast-forward
  if (event.type === 'keyup') {
    if (isTab && !isRoomMode && !isGuestMode) {
      return { action: 'fast-forward-off', preventDefault: true }
    }
    return null
  }

  if (event.ctrlKey || event.altKey || event.metaKey) return null
  if (event.type !== 'keydown') return null

  if (event.repeat) {
    if (isTab && !isRoomMode && !isGuestMode) {
      return { action: 'noop', preventDefault: true }
    }
    return null
  }

  if ((key === 'F5' || code === 'F5') && canSave && !isGuestMode) {
    return { action: 'quick-save', preventDefault: true }
  }
  if ((key === 'F8' || code === 'F8') && canSave && !isGuestMode) {
    return { action: 'quick-load', preventDefault: true }
  }
  if ((key === 'F2' || code === 'F2') && canSave && !isGuestMode) {
    return { action: 'toggle-save-drawer', preventDefault: true }
  }
  if (key === 'F9' || code === 'F9') {
    return { action: 'toggle-mute', preventDefault: true }
  }
  if ((key === 'F10' || code === 'F10' || key === 'Pause' || code === 'Pause') && !isGuestMode) {
    return { action: 'toggle-pause', preventDefault: true }
  }
  if (isTab && !isRoomMode && !isGuestMode) {
    return { action: 'fast-forward-on', preventDefault: true }
  }

  return null
}
