const NON_TEXT_INPUT_TYPES = new Set([
  'button',
  'checkbox',
  'color',
  'file',
  'hidden',
  'image',
  'radio',
  'range',
  'reset',
  'submit',
])

const EDITABLE_SELECTOR = 'input, textarea, select, [contenteditable=""], [contenteditable="true"]'

function isDirectlyEditableNode(node) {
  if (!node || typeof node !== 'object') return false
  if (node.isContentEditable === true) return true
  const tag = typeof node.tagName === 'string' ? node.tagName.toUpperCase() : ''
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true
  if (tag === 'INPUT') {
    const inputType = typeof node.type === 'string' ? node.type.toLowerCase() : 'text'
    return !NON_TEXT_INPUT_TYPES.has(inputType)
  }
  return false
}

export function isEditableEventTarget(target) {
  if (!target || typeof target !== 'object') return false
  if (isDirectlyEditableNode(target)) return true
  if (typeof target.closest === 'function') {
    const ancestor = target.closest(EDITABLE_SELECTOR)
    if (ancestor) {
      if (ancestor === target) return false
      if (isDirectlyEditableNode(ancestor)) return true
      // Matched [contenteditable] ancestor in mock/DOM nodes without tagName match
      const ancestorTag = typeof ancestor.tagName === 'string' ? ancestor.tagName.toUpperCase() : ''
      if (ancestorTag !== 'INPUT') return true
    }
  }
  return false
}
