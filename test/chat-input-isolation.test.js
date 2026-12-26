import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { isEditableEventTarget } from '../src/utils/editableTarget.js'

test('isEditableEventTarget identifies form inputs, textareas, selects, and contenteditable nodes', () => {
  assert.equal(isEditableEventTarget(null), false)
  assert.equal(isEditableEventTarget({ tagName: 'CANVAS' }), false)
  assert.equal(isEditableEventTarget({ tagName: 'INPUT' }), true)
  assert.equal(isEditableEventTarget({ tagName: 'INPUT', type: 'text' }), true)
  assert.equal(isEditableEventTarget({ tagName: 'INPUT', type: 'search' }), true)
  assert.equal(isEditableEventTarget({ tagName: 'INPUT', type: 'range' }), false)
  assert.equal(isEditableEventTarget({ tagName: 'INPUT', type: 'checkbox' }), false)
  assert.equal(isEditableEventTarget({ tagName: 'INPUT', type: 'file' }), false)
  assert.equal(isEditableEventTarget({ tagName: 'BUTTON' }), false)
  assert.equal(isEditableEventTarget({ tagName: 'textarea' }), true)
  assert.equal(isEditableEventTarget({ tagName: 'SELECT' }), true)
  assert.equal(isEditableEventTarget({ tagName: 'DIV', isContentEditable: true }), true)
  assert.equal(
    isEditableEventTarget({
      tagName: 'SPAN',
      closest: (selector) => (selector.includes('contenteditable') ? {} : null),
    }),
    true,
  )
})

test('Player and RoomPanel isolate editable inputs from game key capture and RetroArch bubbling', async () => {
  const [player, roomPanel] = await Promise.all([
    readFile(new URL('../src/views/Player.vue', import.meta.url), 'utf8'),
    readFile(new URL('../src/components/emulator-portal/RoomPanel.vue', import.meta.url), 'utf8'),
  ])

  assert.match(player, /isEditableEventTarget/)
  assert.match(roomPanel, /@keydown\.stop/)
  assert.match(roomPanel, /@keyup\.stop/)
})
