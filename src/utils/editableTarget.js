const EDITABLE_TAGS = new Set(['INPUT', 'TEXTAREA', 'SELECT'])
const EDITABLE_SELECTOR = 'input, textarea, select, [contenteditable=""], [contenteditable="true"]'

export function isEditableEventTarget(target) {
  if (!target || typeof target !== 'object') return false
  if (target.isContentEditable === true) return true
  const tag = typeof target.tagName === 'string' ? target.tagName.toUpperCase() : ''
  if (EDITABLE_TAGS.has(tag)) return true
  if (typeof target.closest === 'function' && target.closest(EDITABLE_SELECTOR)) {
    return true
  }
  return false
}
