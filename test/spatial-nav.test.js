import assert from 'node:assert/strict'
import test from 'node:test'

import {
  collectFocusableCandidates,
  pickNextSpatialTarget,
  resolveUiNavScope,
} from '../src/utils/spatialNav.js'
import { resolvePlayerHotkey } from '../src/utils/playerHotkeys.js'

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

test('pickNextSpatialTarget navigates a 2D card grid, jumps up to filters, and handles 0px-gap touching rows (M2)', () => {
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

  // Touching list rows with 0px vertical gap (row2.top === row1.bottom === 180)
  // vs a small button 2px lower (top: 182) — touching row2 must have primary=0 and win!
  const row1 = box('row-1', 0, 80, 400, 100)
  const touchingRow2 = box('row-2', 0, 180, 400, 100)
  const smallOffsetBtn = box('btn-far', 190, 182, 20, 20)
  assert.equal(
    pickNextSpatialTarget([touchingRow2, smallOffsetBtn], row1.rect, 'down')?.id,
    'row-2',
  )
})

test('resolveUiNavScope ignores non-modal .room-panel during gameplay, confines to menus/overlays, and suspends during gp capture (C1, C5, M4)', () => {
  const fakeOverlay = { id: 'control-popover' }
  const fakeBody = { id: 'body' }

  // .room-panel open during fullscreen Netplay gameplay must NOT activate UI nav (C1)!
  const withRoomPanelDoc = {
    body: fakeBody,
    querySelector: (sel) => (sel === '.room-panel' ? { id: 'room-panel' } : null),
  }
  assert.deepEqual(resolveUiNavScope(withRoomPanelDoc, true), {
    active: false,
    container: null,
    isOverlay: false,
  })

  // Gallery / non-player route -> active on document.body!
  assert.deepEqual(resolveUiNavScope(withRoomPanelDoc, false), {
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

  // InputSettings in gp capture cooldown ([data-gp-listening="1"]) -> suspended!
  const gpListeningPanel = {
    id: 'is-panel',
    getAttribute: (attr) => (attr === 'data-gp-listening' ? '1' : null),
    querySelector: () => null,
  }
  const withGpCaptureDoc = {
    body: fakeBody,
    querySelector: (sel) => (sel === '.is-panel' ? gpListeningPanel : null),
  }
  assert.deepEqual(resolveUiNavScope(withGpCaptureDoc, true), {
    active: false,
    container: gpListeningPanel,
    isOverlay: true,
  })
})

test('collectFocusableCandidates skips hidden ancestors and resolvePlayerHotkey yields to 2P-4P solo bindings (M1, M4)', () => {
  const visibleEl = {
    id: 'ok',
    getAttribute: () => null,
    closest: () => null,
    getBoundingClientRect: () => ({ width: 40, height: 24 }),
  }
  const hiddenAncestorEl = {
    id: 'aria-hidden-child',
    getAttribute: () => null,
    closest: (sel) => (sel.includes('aria-hidden') ? {} : null),
    getBoundingClientRect: () => ({ width: 40, height: 24 }),
  }
  const items = collectFocusableCandidates({
    querySelectorAll: () => [visibleEl, hiddenAncestorEl],
  })
  assert.deepEqual(items.map((x) => x.element.id), ['ok'])

  // 2P binding Tab as gameplay key in solo mode suppresses fast-forward hotkey (M1)
  const tabEvent = { type: 'keydown', key: 'Tab', code: 'Tab', target: null }
  assert.equal(
    resolvePlayerHotkey(tabEvent, {
      isRoomMode: false,
      player1Keyboard: { a: 'k' },
      extraKeyboards: [{ select: 'tab' }],
    }),
    null,
  )
})
