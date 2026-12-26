import { ref } from 'vue'
import { mount } from '@vue/test-utils'
import { describe, expect, test, vi } from 'vitest'

vi.mock('../../src/composables/useAuth.js', () => ({
  useAuth: () => ({ user: ref(null) }),
}))

import InputSettings from '../../src/components/InputSettings.vue'

describe('InputSettings hot-apply remapping', () => {
  test('reveals apply-input-now button when a key binding changes while canHotApply is true', async () => {
    const wrapper = mount(InputSettings, {
      attachTo: document.body,
      global: {
        stubs: { teleport: true },
      },
      props: {
        platform: 'nes',
        canHotApply: true,
      },
    })

    try {
      expect(wrapper.find('[data-testid="apply-input-now"]').exists()).toBe(false)

      const firstSlot = wrapper.get('.is-slot')
      await firstSlot.trigger('click')
      // Escape while listening cancels rebind instead of binding 'escape'
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }))
      await wrapper.vm.$nextTick()
      expect(wrapper.find('[data-testid="apply-input-now"]').exists()).toBe(false)

      await firstSlot.trigger('click')
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 't', code: 'KeyT', bubbles: true }))
      await wrapper.vm.$nextTick()

      const applyBtn = wrapper.get('[data-testid="apply-input-now"]')
      expect(applyBtn.text()).toContain('保存并立即应用')
      await applyBtn.trigger('click')
      expect(wrapper.emitted('apply-now')).toHaveLength(1)
    } finally {
      wrapper.unmount()
    }
  })
})
