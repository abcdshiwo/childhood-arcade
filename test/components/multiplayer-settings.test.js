import { ref } from 'vue'
import { mount } from '@vue/test-utils'
import { describe, expect, test, vi } from 'vitest'

vi.mock('../../src/composables/useAuth.js', () => ({
  useAuth: () => ({ user: ref(null) }),
}))

import InputSettings from '../../src/components/InputSettings.vue'
import ControlPopover from '../../src/components/emulator-portal/ControlPopover.vue'
import { useInputMapping } from '../../src/composables/useInputMapping.js'

describe('1P-4P Multi-Player Control Center & Arcade Multi-Player Controls', () => {
  test('switches 1P..4P tabs, applies 1P-keyboard + 2P-gamepad preset, and enables hot-apply', async () => {
    const { mapping, setPlayerPadIndex } = useInputMapping()
    setPlayerPadIndex(1, 0)
    setPlayerPadIndex(2, 1)

    const wrapper = mount(InputSettings, {
      attachTo: document.body,
      global: { stubs: { teleport: true } },
      props: {
        platform: 'arcade',
        canHotApply: true,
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
      setPlayerPadIndex(1, 0)
      setPlayerPadIndex(2, 1)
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
