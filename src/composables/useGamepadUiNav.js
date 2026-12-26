import { onMounted, onBeforeUnmount } from 'vue'
import {
  collectFocusableCandidates,
  pickNextSpatialTarget,
  resolveUiNavScope,
} from '../utils/spatialNav.js'
import { readPhysicalGamepads } from '../utils/physicalGamepads.js'
import { isEditableEventTarget } from '../utils/editableTarget.js'

const NAV_AXIS_THRESHOLD = 0.52
const INITIAL_REPEAT_DELAY_MS = 320
const REPEAT_INTERVAL_MS = 110

function readPadDirection(pad) {
  if (!pad) return null
  if (pad.buttons?.[12]?.pressed) return 'up'
  if (pad.buttons?.[13]?.pressed) return 'down'
  if (pad.buttons?.[14]?.pressed) return 'left'
  if (pad.buttons?.[15]?.pressed) return 'right'

  const ax = Number(pad.axes?.[0] || 0)
  const ay = Number(pad.axes?.[1] || 0)
  if (Math.abs(ax) >= Math.abs(ay)) {
    if (ax <= -NAV_AXIS_THRESHOLD) return 'left'
    if (ax >= NAV_AXIS_THRESHOLD) return 'right'
  } else {
    if (ay <= -NAV_AXIS_THRESHOLD) return 'up'
    if (ay >= NAV_AXIS_THRESHOLD) return 'down'
  }
  return null
}

function cycleSelectElement(selectEl) {
  const options = Array.from(selectEl.options || [])
  const enabledIndices = options
    .map((opt, idx) => (opt.disabled ? -1 : idx))
    .filter((idx) => idx >= 0)
  if (enabledIndices.length === 0) return
  const pos = enabledIndices.indexOf(selectEl.selectedIndex)
  const nextIdx = enabledIndices[(pos + 1) % enabledIndices.length]
  selectEl.selectedIndex = nextIdx
  selectEl.value = options[nextIdx].value
  selectEl.dispatchEvent(new Event('change', { bubbles: true }))
}

function stepRangeElement(rangeEl, direction) {
  const min = rangeEl.min !== '' ? Number(rangeEl.min) : 0
  const max = rangeEl.max !== '' ? Number(rangeEl.max) : 100
  const rawStep = Number(rangeEl.step) || 1
  const delta = Math.max(rawStep, Math.round((max - min) / 20) || 1)
  const current = Number(rangeEl.value || 0)
  const next = Math.min(max, Math.max(min, current + (direction === 'right' ? delta : -delta)))
  if (next === current) return
  rangeEl.value = String(next)
  rangeEl.dispatchEvent(new Event('input', { bubbles: true }))
  rangeEl.dispatchEvent(new Event('change', { bubbles: true }))
}

export function useGamepadUiNav({ route, router } = {}) {
  let rafId = null
  let activeDirection = null
  let nextRepeatAt = 0
  let prevConfirm = false
  let prevBack = false

  function markGamepadVisualMode(active) {
    if (typeof document === 'undefined' || !document.documentElement) return
    if (active) document.documentElement.dataset.gamepadNav = '1'
    else delete document.documentElement.dataset.gamepadNav
  }

  function stepMove(container, direction) {
    const candidates = collectFocusableCandidates(container)
    if (candidates.length === 0) return

    const activeEl = document.activeElement
    const currentItem = candidates.find((c) => c.element === activeEl) || null

    // Allow Left/Right D-Pad or stick to adjust focused range sliders (e.g. volume)
    if (
      currentItem &&
      activeEl?.tagName === 'INPUT' &&
      activeEl.type === 'range' &&
      (direction === 'left' || direction === 'right')
    ) {
      markGamepadVisualMode(true)
      stepRangeElement(activeEl, direction)
      return
    }

    const nextEl = currentItem
      ? pickNextSpatialTarget(
          candidates.filter((c) => c.element !== activeEl),
          currentItem.rect,
          direction,
        )
      : candidates[0].element

    if (nextEl) {
      markGamepadVisualMode(true)
      try {
        nextEl.focus({ preventScroll: true })
        nextEl.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
      } catch {}
    }
  }

  function triggerConfirm(container) {
    markGamepadVisualMode(true)
    const candidates = collectFocusableCandidates(container)
    if (candidates.length === 0) return

    const activeEl = document.activeElement
    const inScope = candidates.some((c) => c.element === activeEl)
    if (!inScope) {
      try {
        candidates[0].element.focus({ preventScroll: true })
        candidates[0].element.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
      } catch {}
      return
    }

    if (activeEl?.tagName === 'SELECT') {
      cycleSelectElement(activeEl)
      return
    }

    try {
      activeEl.click?.()
    } catch {}
  }

  function triggerBack(scope) {
    markGamepadVisualMode(true)
    const activeEl = document.activeElement
    if (activeEl && isEditableEventTarget(activeEl)) {
      try { activeEl.blur?.() } catch {}
      return
    }

    if (scope.isOverlay) {
      const target = activeEl || scope.container || document
      const ev = new KeyboardEvent('keydown', {
        key: 'Escape',
        code: 'Escape',
        bubbles: true,
        cancelable: true,
      })
      const notCancelled = target.dispatchEvent(ev)
      if (notCancelled && scope.container?.isConnected) {
        const closeBtn = scope.container.querySelector?.(
          '[aria-label="关闭"], .is-close, .sd-close',
        )
        closeBtn?.click?.()
      }
      return
    }
    if (route?.path && route.path !== '/') {
      router?.push?.('/')
    }
  }

  function poll(now = performance.now()) {
    const pads = readPhysicalGamepads().filter((p) => p && p.connected !== false)
    if (pads.length === 0) {
      rafId = null
      activeDirection = null
      prevConfirm = false
      prevBack = false
      return
    }

    let dir = null
    for (const pad of pads) {
      dir = readPadDirection(pad)
      if (dir) break
    }

    const isFullscreenPlayer = Boolean(route?.meta?.fullscreen)
    const scope = resolveUiNavScope(document, isFullscreenPlayer)

    if (!scope.active || !scope.container) {
      // Latch held buttons AND deflected stick across scope transitions (e.g. L3+R3
      // opening ControlPopover or gp capture completing) so no stale edge fires!
      prevConfirm = pads.some((p) => Boolean(p.buttons?.[0]?.pressed))
      prevBack = pads.some((p) => Boolean(p.buttons?.[1]?.pressed))
      activeDirection = dir
      nextRepeatAt = dir ? now + INITIAL_REPEAT_DELAY_MS : 0
      rafId = requestAnimationFrame(poll)
      return
    }

    if (!dir) {
      activeDirection = null
      nextRepeatAt = 0
    } else if (dir !== activeDirection) {
      activeDirection = dir
      nextRepeatAt = now + INITIAL_REPEAT_DELAY_MS
      stepMove(scope.container, dir)
    } else if (now >= nextRepeatAt) {
      nextRepeatAt = now + REPEAT_INTERVAL_MS
      stepMove(scope.container, dir)
    }

    const confirmPressed = pads.some((p) => Boolean(p.buttons?.[0]?.pressed))
    if (confirmPressed && !prevConfirm) {
      triggerConfirm(scope.container)
    }
    prevConfirm = confirmPressed

    const backPressed = pads.some((p) => Boolean(p.buttons?.[1]?.pressed))
    if (backPressed && !prevBack) {
      triggerBack(scope)
    }
    prevBack = backPressed

    rafId = requestAnimationFrame(poll)
  }

  function start() {
    if (!rafId && typeof requestAnimationFrame === 'function') {
      rafId = requestAnimationFrame(poll)
    }
  }

  function stop() {
    if (rafId && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(rafId)
      rafId = null
    }
  }

  function onPointerActivity() {
    markGamepadVisualMode(false)
  }

  onMounted(() => {
    if (typeof window === 'undefined') return
    window.addEventListener('gamepadconnected', start)
    window.addEventListener('pointerdown', onPointerActivity, { passive: true })
    start()
  })

  onBeforeUnmount(() => {
    stop()
    if (typeof window === 'undefined') return
    window.removeEventListener('gamepadconnected', start)
    window.removeEventListener('pointerdown', onPointerActivity)
  })
}
