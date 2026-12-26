import { mount } from '@vue/test-utils'
import { describe, expect, test } from 'vitest'

import SaveDrawer from '../../src/components/emulator-portal/SaveDrawer.vue'

function sampleSlots() {
  return [
    {
      slot: 0,
      label: '自动存档',
      isAuto: true,
      exists: true,
      size: 16384,
      updatedAt: 1_700_000_000_000,
      source: 'cloud',
      hasThumbnail: false,
      thumbnailUrl: null,
    },
    ...[1, 2, 3, 4, 5].map((slot) => ({
      slot,
      label: `槽位 ${slot}`,
      isAuto: false,
      exists: slot === 1,
      size: slot === 1 ? 32768 : null,
      updatedAt: slot === 1 ? 1_700_000_050_000 : null,
      source: slot === 1 ? 'cloud' : null,
      hasThumbnail: slot === 1,
      thumbnailUrl: slot === 1 ? '/api/saves/7/thumbnail?buildId=41&slot=1&v=1' : null,
    })),
  ]
}

describe('SaveDrawer multi-slot save manager UI', () => {
  test('renders Auto + 5 manual slots, emits slot actions, and toggles autoSaveOnExit', async () => {
    const wrapper = mount(SaveDrawer, {
      props: {
        open: true,
        slots: sampleSlots(),
        sramInfo: { exists: true, size: 8192, updatedAt: 1_700_000_000_000, source: 'cloud' },
        activeManualSlot: 1,
        autoSaveOnExit: true,
        busySlot: null,
      },
    })

    const cards = wrapper.findAll('[data-testid^="save-slot-card-"]')
    expect(cards).toHaveLength(6)
    expect(wrapper.text()).toContain('自动存档')
    expect(wrapper.text()).toContain('电池存档已同步')

    // Auto slot has load/export/delete, but no manual overwrite button
    expect(wrapper.find('[data-testid="save-btn-0"]').exists()).toBe(false)
    await wrapper.get('[data-testid="load-btn-0"]').trigger('click')
    expect(wrapper.emitted('load-slot')?.[0]).toEqual([0])

    // Manual slot 1 has save, load, export, delete
    await wrapper.get('[data-testid="save-btn-2"]').trigger('click')
    expect(wrapper.emitted('save-slot')?.[0]).toEqual([2])

    await wrapper.get('[data-testid="export-btn-1"]').trigger('click')
    expect(wrapper.emitted('export-slot')?.[0]).toEqual([1])

    await wrapper.get('[data-testid="delete-btn-1"]').trigger('click')
    expect(wrapper.emitted('delete-slot')?.[0]).toEqual([1])

    // Toggle autoSaveOnExit
    const toggle = wrapper.get('[data-testid="auto-save-toggle"]')
    await toggle.setValue(false)
    expect(wrapper.emitted('update:autoSaveOnExit')?.[0]).toEqual([false])
  })
})
