// Note: `.room-panel` is intentionally NOT in OVERLAY_SELECTORS because RoomPanel
// is a non-modal side drawer during active Netplay gameplay (C1).
const OVERLAY_SELECTORS = [
  '.is-panel',
  '.dialog[role="dialog"]',
  '[data-testid="control-popover"]',
  '[data-testid="save-drawer"]',
  '.ver-menu',
  '.app-header .menu',
]

const FOCUSABLE_SELECTOR = [
  'a[href]:not([tabindex="-1"])',
  'button:not(:disabled):not([tabindex="-1"])',
  'input:not(:disabled):not([type="hidden"]):not([tabindex="-1"])',
  'select:not(:disabled):not([tabindex="-1"])',
  'textarea:not(:disabled):not([tabindex="-1"])',
  '[tabindex="0"]',
].join(', ')

export function resolveUiNavScope(documentRef, isFullscreenPlayerRoute = false) {
  if (!documentRef || typeof documentRef.querySelector !== 'function') {
    return { active: false, container: null, isOverlay: false }
  }

  for (const selector of OVERLAY_SELECTORS) {
    const overlay = documentRef.querySelector(selector)
    if (overlay) {
      // Suspend UI nav while InputSettings is actively listening or cooling down after capture
      const gpListeningAttr = overlay.getAttribute?.('data-gp-listening') === '1'
      const slotListening =
        typeof overlay.querySelector === 'function' && Boolean(overlay.querySelector('.is-slot.listening'))
      if (gpListeningAttr || slotListening) {
        return { active: false, container: overlay, isOverlay: true }
      }
      return { active: true, container: overlay, isOverlay: true }
    }
  }

  if (isFullscreenPlayerRoute) {
    return { active: false, container: null, isOverlay: false }
  }

  return {
    active: Boolean(documentRef.body),
    container: documentRef.body || null,
    isOverlay: false,
  }
}

export function collectFocusableCandidates(container) {
  if (!container || typeof container.querySelectorAll !== 'function') return []
  const nodes = Array.from(container.querySelectorAll(FOCUSABLE_SELECTOR))
  const out = []
  for (const el of nodes) {
    if (el.getAttribute?.('aria-hidden') === 'true') continue
    if (el.closest?.('[aria-hidden="true"], [inert]')) continue
    if (typeof getComputedStyle === 'function' && typeof Node !== 'undefined' && el instanceof Node) {
      try {
        if (getComputedStyle(el)?.visibility === 'hidden') continue
      } catch {}
    }
    const rect = el.getBoundingClientRect?.()
    if (!rect || !(rect.width > 0) || !(rect.height > 0)) continue
    out.push({ element: el, rect })
  }
  return out
}

export function pickNextSpatialTarget(candidates, currentRect, direction) {
  if (!Array.isArray(candidates) || candidates.length === 0) return null
  if (!currentRect) return candidates[0]?.element ?? null

  const curCx = currentRect.left + currentRect.width / 2
  const curCy = currentRect.top + currentRect.height / 2

  let bestElement = null
  let bestScore = Infinity

  for (const { element, rect } of candidates) {
    if (!rect || !(rect.width > 0) || !(rect.height > 0)) continue
    const cx = rect.left + rect.width / 2
    const cy = rect.top + rect.height / 2

    let primary = 0
    let ortho = 0

    if (direction === 'right') {
      if (cx <= curCx + 2) continue
      const gap = rect.left - currentRect.right
      primary = gap >= 0 ? gap : (cx - curCx)
      const overlap = Math.min(rect.bottom, currentRect.bottom) - Math.max(rect.top, currentRect.top)
      ortho = Math.abs(cy - curCy) * (overlap > 4 ? 0.35 : 1)
    } else if (direction === 'left') {
      if (cx >= curCx - 2) continue
      const gap = currentRect.left - rect.right
      primary = gap >= 0 ? gap : (curCx - cx)
      const overlap = Math.min(rect.bottom, currentRect.bottom) - Math.max(rect.top, currentRect.top)
      ortho = Math.abs(cy - curCy) * (overlap > 4 ? 0.35 : 1)
    } else if (direction === 'down') {
      if (cy <= curCy + 2) continue
      const gap = rect.top - currentRect.bottom
      primary = gap >= 0 ? gap : (cy - curCy)
      const overlap = Math.min(rect.right, currentRect.right) - Math.max(rect.left, currentRect.left)
      ortho = Math.abs(cx - curCx) * (overlap > 4 ? 0.35 : 1)
    } else if (direction === 'up') {
      if (cy >= curCy - 2) continue
      const gap = currentRect.top - rect.bottom
      primary = gap >= 0 ? gap : (curCy - cy)
      const overlap = Math.min(rect.right, currentRect.right) - Math.max(rect.left, currentRect.left)
      ortho = Math.abs(cx - curCx) * (overlap > 4 ? 0.35 : 1)
    } else {
      return null
    }

    const score = primary + 2.4 * ortho
    if (score < bestScore) {
      bestScore = score
      bestElement = element
    }
  }

  return bestElement
}
