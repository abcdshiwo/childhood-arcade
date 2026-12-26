import { defineComponent, h, nextTick, ref } from 'vue'
import { mount } from '@vue/test-utils'
import { describe, expect, test, vi } from 'vitest'

vi.mock('../../src/composables/useAuth.js', () => ({
  useAuth: () => ({ user: ref(null) }),
}))

import InputSettings from '../../src/components/InputSettings.vue'
import ControlPopover from '../../src/components/emulator-portal/ControlPopover.vue'
import { PLAYER_IDS, useInputMapping } from '../../src/composables/useInputMapping.js'
import { useGamepadUiNav } from '../../src/composables/useGamepadUiNav.js'

function makePad(index, { buttons = {}, axes = [0, 0] } = {}) {
  const btnArray = Array.from({ length: 17 }, (_, i) => ({
    pressed: Boolean(buttons[i]),
    value: buttons[i] ? 1 : 0,
  }))
  return {
    index,
    id: 'Xbox Wireless Controller',
    connected: true,
    buttons: btnArray,
    axes,
  }
}

describe('1P-4P Multi-Player Control Center & Arcade Multi-Player Controls', () => {
  test('switches 1P..4P tabs, applies 1P-keyboard + 2P-gamepad preset, and preserves dirty state against appliedSnapshot (I6)', async () => {
    const { mapping, setPlayerPadIndex, resetKeyboard, resetGamepad } = useInputMapping()
    for (const p of PLAYER_IDS) {
      setPlayerPadIndex(p, p - 1)
      resetKeyboard(p)
      resetGamepad(p)
    }
    const bootSnapshot = JSON.stringify(mapping.value)

    const wrapper = mount(InputSettings, {
      attachTo: document.body,
      global: { stubs: { teleport: true } },
      props: {
        platform: 'arcade',
        canHotApply: true,
        appliedSnapshot: bootSnapshot,
      },
    })

    try {
      expect(wrapper.findAll('[data-testid^="player-tab-"]')).toHaveLength(4)

      // Switch to 2P tab and verify default Arrow Up ('↑') binding
      await wrapper.get('[data-testid="player-tab-2"]').trigger('click')
      expect(wrapper.text()).toContain('↑')

      // Click 1P Keyboard + 2P Gamepad #1 quick preset
      await wrapper.get('[data-testid="preset-kb-plus-pad"]').trigger('click')
      expect(mapping.value.players[1].padIndex).toBeNull()
      expect(mapping.value.players[2].padIndex).toBe(0)

      // Preset changed mapping -> hot-apply button appears immediately
      const applyBtn = wrapper.get('[data-testid="apply-input-now"]')
      await applyBtn.trigger('click')
      expect(wrapper.emitted('apply-now')).toHaveLength(1)
    } finally {
      wrapper.unmount()
    }

    // Re-open InputSettings without rebooting (same bootSnapshot) -> apply-input-now STILL shown (I6)!
    const reopened = mount(InputSettings, {
      attachTo: document.body,
      global: { stubs: { teleport: true } },
      props: {
        platform: 'arcade',
        canHotApply: true,
        appliedSnapshot: bootSnapshot,
      },
    })
    try {
      expect(reopened.find('[data-testid="apply-input-now"]').exists()).toBe(true)
    } finally {
      reopened.unmount()
      for (const p of PLAYER_IDS) {
        setPlayerPadIndex(p, p - 1)
        resetKeyboard(p)
        resetGamepad(p)
      }
    }
  })

  test('cancels armed listener on tab switch, ignores held A / Guide (16) during gp capture, and protects padIndex in guest mode (C5, I5)', async () => {
    const { mapping, applySplitKeyboardGamepadPreset, setPlayerPadIndex, resetKeyboard, resetGamepad } = useInputMapping()
    applySplitKeyboardGamepadPreset() // 1P padIndex = null, 2P padIndex = 0

    let currentPads = [makePad(0, { buttons: { 0: true } })] // A (button 0) currently held!
    const origGetGamepads = navigator.getGamepads
    const origRaf = globalThis.requestAnimationFrame
    const origCaf = globalThis.cancelAnimationFrame
    const rafCallbacks = new Map()
    let nextRaf = 1
    Object.defineProperty(navigator, 'getGamepads', {
      value: () => currentPads,
      configurable: true,
      writable: true,
    })
    globalThis.requestAnimationFrame = (cb) => {
      const id = nextRaf++
      rafCallbacks.set(id, cb)
      return id
    }
    globalThis.cancelAnimationFrame = (id) => rafCallbacks.delete(id)
    const flushFrame = () => {
      const cbs = [...rafCallbacks.values()]
      rafCallbacks.clear()
      for (const cb of cbs) cb(performance.now())
    }

    const wrapper = mount(InputSettings, {
      attachTo: document.body,
      global: { stubs: { teleport: true } },
      props: {
        platform: 'fc',
        isGuestMode: true,
      },
    })

    try {
      // Start listening on keyboard slot, then switch to gamepad tab -> keyboard listener disarmed!
      await wrapper.find('.is-slot').trigger('click')
      expect(wrapper.find('.is-slot.listening').exists()).toBe(true)
      const tabBtns = wrapper.findAll('.is-tabs button')
      await tabBtns[1].trigger('click')
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'x', code: 'KeyX', bubbles: true }))
      expect(mapping.value.players[1].keyboard.up).toBe('w')

      // Click first gamepad slot while button 0 (A) is ALREADY held -> must NOT self-bind button 0 on same frame (C5)!
      const gpSlot = wrapper.find('.is-slot')
      await gpSlot.trigger('click')
      expect(wrapper.find('.is-slot.listening').exists()).toBe(true)
      flushFrame()
      expect(wrapper.find('.is-slot.listening').exists()).toBe(true)

      // Release button 0, press Guide (16) -> ignored (I5)!
      currentPads = [makePad(0, { buttons: { 16: true } })]
      flushFrame()
      expect(wrapper.find('.is-slot.listening').exists()).toBe(true)

      // Press button 5 (RB) -> captured! And guest mode must NOT steal padIndex 0 from local 2P (I5)!
      currentPads = [makePad(0, { buttons: { 5: true } })]
      flushFrame()
      await nextTick()
      expect(wrapper.find('.is-slot.listening').exists()).toBe(false)
      expect(mapping.value.players[2].padIndex).toBe(0)
    } finally {
      wrapper.unmount()
      globalThis.requestAnimationFrame = origRaf
      globalThis.cancelAnimationFrame = origCaf
      Object.defineProperty(navigator, 'getGamepads', {
        value: origGetGamepads,
        configurable: true,
        writable: true,
      })
      for (const p of PLAYER_IDS) {
        setPlayerPadIndex(p, p - 1)
        resetKeyboard(p)
        resetGamepad(p)
      }
    }
  })

  test('useGamepadUiNav cycles <select>, steps <input type="range">, and closes .dialog[role="dialog"] on B (I1, I2)', async () => {
    let currentPads = [makePad(0)]
    const origGetGamepads = navigator.getGamepads
    const origRaf = globalThis.requestAnimationFrame
    const origCaf = globalThis.cancelAnimationFrame
    const rafCallbacks = new Map()
    let nextRaf = 1
    Object.defineProperty(navigator, 'getGamepads', {
      value: () => currentPads,
      configurable: true,
      writable: true,
    })
    globalThis.requestAnimationFrame = (cb) => {
      const id = nextRaf++
      rafCallbacks.set(id, cb)
      return id
    }
    globalThis.cancelAnimationFrame = (id) => rafCallbacks.delete(id)
    const flushFrame = (ts = 1000) => {
      const cbs = [...rafCallbacks.values()]
      rafCallbacks.clear()
      for (const cb of cbs) cb(ts)
    }

    const selectVal = ref('a')
    const sliderVal = ref(50)
    const closedCount = ref(0)

    const Harness = defineComponent({
      setup() {
        useGamepadUiNav({ route: { path: '/', meta: {} }, router: { push: vi.fn() } })
        return () =>
          h('div', { class: 'dialog', role: 'dialog' }, [
            h('button', {
              type: 'button',
              'aria-label': '关闭',
              onClick: () => { closedCount.value += 1 },
            }, '×'),
            h('select', {
              id: 'test-sel',
              value: selectVal.value,
              onChange: (e) => { selectVal.value = e.target.value },
            }, [
              h('option', { value: 'a' }, 'Opt A'),
              h('option', { value: 'b' }, 'Opt B'),
            ]),
            h('input', {
              id: 'test-range',
              type: 'range',
              min: '0',
              max: '100',
              value: sliderVal.value,
              onInput: (e) => { sliderVal.value = Number(e.target.value) },
            }),
          ])
      },
    })

    const wrapper = mount(Harness, { attachTo: document.body })
    // Give jsdom elements positive bounding boxes so collectFocusableCandidates includes them
    for (const el of wrapper.element.querySelectorAll('button, select, input')) {
      el.getBoundingClientRect = () => ({ left: 10, top: 10, right: 110, bottom: 40, width: 100, height: 30 })
    }

    try {
      const selEl = wrapper.get('#test-sel').element
      selEl.focus()
      currentPads = [makePad(0, { buttons: { 0: true } })] // Press A on <select> -> cycles option!
      flushFrame(1000)
      expect(selectVal.value).toBe('b')

      currentPads = [makePad(0)]
      flushFrame(1020)

      const rangeEl = wrapper.get('#test-range').element
      rangeEl.focus()
      currentPads = [makePad(0, { buttons: { 15: true } })] // Press D-Pad Right on range -> steps +5!
      flushFrame(1040)
      expect(sliderVal.value).toBe(55)

      currentPads = [makePad(0, { buttons: { 1: true } })] // Press B inside dialog -> clicks [aria-label="关闭"]!
      flushFrame(1060)
      expect(closedCount.value).toBe(1)
    } finally {
      wrapper.unmount()
      globalThis.requestAnimationFrame = origRaf
      globalThis.cancelAnimationFrame = origCaf
      Object.defineProperty(navigator, 'getGamepads', {
        value: origGetGamepads,
        configurable: true,
        writable: true,
      })
    }
  })

  test('ControlPopover exposes 2P-4P quick arcade coin and start actions in solo arcade mode', async () => {
    const wrapper = mount(ControlPopover, {
      props: {
        open: true,
        isPaused: false,
        isMuted: false,
        volume: 100,
        isFastForward: false,
        canControlEmulation: true,
        canFastForward: true,
        showLocalArcadeMultiplayer: true,
      },
    })

    await wrapper.get('[data-testid="arcade-p2-coin"]').trigger('click')
    await wrapper.get('[data-testid="arcade-p2-start"]').trigger('click')

    expect(wrapper.emitted('arcade-player-control')).toEqual([
      [{ player: 2, button: 'select' }],
      [{ player: 2, button: 'start' }],
    ])
  })
})
