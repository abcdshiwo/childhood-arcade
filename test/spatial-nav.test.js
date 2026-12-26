import assert from 'node:assert/strict'
import test from 'node:test'

import {
  pickNextSpatialTarget,
  resolveUiNavScope,
} from '../src/utils/spatialNav.js'

function box(id, left, top, width = 160, height = 120) {
  return {
    element: { id },
    rect: {
      left,
      top,
      right: left + width,
      bottom: top + height,
      width,
      height,
    },
  }
}

test('pickNextSpatialTarget navigates a 2D card grid and jumps up to filter controls', () => {
  const searchTab = box('tab-all', 40, 20, 90, 36)
  const card00 = box('card-0-0', 40, 100)
  const card01 = box('card-0-1', 220, 100)
  const card02 = box('card-0-2', 400, 100)
  const card10 = box('card-1-0', 40, 240)
  const card11 = box('card-1-1', 220, 240)
  const candidates = [searchTab, card00, card01, card02, card10, card11]

  assert.equal(pickNextSpatialTarget(candidates, card00.rect, 'right')?.id, 'card-0-1')
  assert.equal(pickNextSpatialTarget(candidates, card01.rect, 'right')?.id, 'card-0-2')
  assert.equal(pickNextSpatialTarget(candidates, card01.rect, 'left')?.id, 'card-0-0')
  assert.equal(pickNextSpatialTarget(candidates, card00.rect, 'down')?.id, 'card-1-0')
  assert.equal(pickNextSpatialTarget(candidates, card11.rect, 'up')?.id, 'card-0-1')
  assert.equal(pickNextSpatialTarget(candidates, card00.rect, 'up')?.id, 'tab-all')
})

test('resolveUiNavScope stays dormant during unobstructed gameplay and confines to open overlays', () => {
  const fakeOverlay = { id: 'control-popover' }
  const fakeBody = { id: 'body' }

  const noOverlayDoc = {
    body: fakeBody,
    querySelector: () => null,
  }
  // Unobstructed fullscreen Player -> dormant!
  assert.deepEqual(resolveUiNavScope(noOverlayDoc, true), {
    active: false,
    container: null,
    isOverlay: false,
  })
  // Gallery / non-player route -> active on document.body!
  assert.deepEqual(resolveUiNavScope(noOverlayDoc, false), {
    active: true,
    container: fakeBody,
    isOverlay: false,
  })

  // Fullscreen Player WITH ControlPopover open -> active and confined to popover!
  const withPopoverDoc = {
    body: fakeBody,
    querySelector: (sel) => (sel.includes('control-popover') ? fakeOverlay : null),
  }
  assert.deepEqual(resolveUiNavScope(withPopoverDoc, true), {
    active: true,
    container: fakeOverlay,
    isOverlay: true,
  })
})
