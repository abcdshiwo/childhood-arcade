import { mount } from '@vue/test-utils'
import { describe, expect, test } from 'vitest'

import ControlPopover from '../../src/components/emulator-portal/ControlPopover.vue'

describe('ControlPopover runtime controls', () => {
  test('emits pause, mute, volume, fast-forward, keymap hint, and two-step reset confirmation', async () => {
    const wrapper = mount(ControlPopover, {
      props: {
        open: true,
        isPaused: false,
        isMuted: false,
        volume: 80,
        isFastForward: false,
        canControlEmulation: true,
        canFastForward: true,
      },
    })

    await wrapper.get('[data-testid="ctrl-pause"]').trigger('click')
    expect(wrapper.emitted('toggle-pause')).toHaveLength(1)

    await wrapper.get('[data-testid="ctrl-mute"]').trigger('click')
    expect(wrapper.emitted('toggle-mute')).toHaveLength(1)

    const slider = wrapper.get('[data-testid="ctrl-volume"]')
    await slider.setValue('45')
    expect(wrapper.emitted('update:volume')?.[0]).toEqual([45])

    await wrapper.get('[data-testid="ctrl-fast-forward"]').trigger('click')
    expect(wrapper.emitted('toggle-fast-forward')).toHaveLength(1)

    await wrapper.get('[data-testid="ctrl-keymap-hint"]').trigger('click')
    expect(wrapper.emitted('show-keymap-hint')).toHaveLength(1)

    // Reset requires two clicks (confirmation guard)
    const resetBtn = wrapper.get('[data-testid="ctrl-reset"]')
    await resetBtn.trigger('click')
    expect(wrapper.emitted('reset-game')).toBeUndefined()
    expect(resetBtn.text()).toContain('确认重置')

    await resetBtn.trigger('click')
    expect(wrapper.emitted('reset-game')).toHaveLength(1)
  })
})
